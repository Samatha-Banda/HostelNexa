"""Database layer: uses MongoDB + live CSV sync when reachable, otherwise single-CSV storage."""
import copy
import csv
import json
import os
import re
import threading
import time
import uuid

_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MONGO_URL = os.getenv("MONGO_URL") or "mongodb://localhost:27017"
DB_NAME = os.getenv("DB_NAME") or "hostelnexa_v2"
CSV_PATH = os.getenv("CSV_DB_PATH") or os.path.join(_ROOT, "hostelnexa_data.csv")
STUDENT_CSV_PATH = os.getenv("STUDENT_CSV_PATH") or os.path.join(
    os.path.dirname(os.path.abspath(CSV_PATH)), "student_profiles.csv"
)
USING_MOCK = False

_PRIORITY_COLS = [
    "collection", "_id", "college_id", "college_code", "college_name", "role",
    "name", "email", "student_id", "password_hash", "phone", "gender",
    "branch", "year", "dob", "hostel", "block", "room",
    "parent_name", "parent_email", "parent_phone", "emergency_contact",
    "status", "created_at",
]

_STUDENT_PROFILE_COLS = [
    "_id", "college_id", "college_code", "college_name", "student_id", "name",
    "email", "password_hash", "gender", "branch", "year", "dob", "phone",
    "hostel", "block", "room", "emergency_contact", "parent_name",
    "parent_email", "parent_phone", "claimed", "created_at",
]


def _encode_cell(val):
    """Return (csv_text, type_tag) where type_tag is None for plain non-empty strings."""
    if val is None:
        return "", "null"
    if isinstance(val, bool):
        return ("true" if val else "false"), "bool"
    if isinstance(val, int):
        return str(val), "int"
    if isinstance(val, float):
        return str(val), "float"
    if isinstance(val, (list, dict)):
        return json.dumps(val, ensure_ascii=False, default=str), "json"
    s = str(val)
    return (s, "empty") if s == "" else (s, None)


def _decode_cell(raw, tag):
    """Restore the original Python value from a CSV cell and optional type tag."""
    if tag == "null":
        return None
    if tag == "empty":
        return ""
    if tag == "bool":
        return raw.lower() == "true"
    if tag == "int":
        return int(raw)
    if tag == "float":
        return float(raw)
    if tag == "json":
        return json.loads(raw)
    if raw and raw[0] in "[{":
        try:
            return json.loads(raw)
        except Exception:
            pass
    return raw


def _atomic_write_csv(path, fieldnames, rows):
    os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
    tmp = path + ".tmp"
    with open(tmp, "w", newline="", encoding="utf-8-sig") as f:
        writer = csv.DictWriter(f, fieldnames=fieldnames, restval="")
        writer.writeheader()
        writer.writerows(rows)
    for i in range(3):
        try:
            os.replace(tmp, path)
            return
        except PermissionError:
            if i == 2:
                raise
            time.sleep(0.05)


def _write_full_csv(cols_dict, path):
    all_keys = set()
    rows = []
    for col, docs in cols_dict.items():
        for doc in docs:
            all_keys.update(doc.keys())
            types = {}
            row = {"collection": col}
            for k, v in doc.items():
                text, tag = _encode_cell(v)
                row[k] = text
                if tag:
                    types[k] = tag
            row["_types"] = json.dumps(types, ensure_ascii=False) if types else ""
            rows.append(row)

    ordered = [c for c in _PRIORITY_COLS if c == "collection" or c in all_keys]
    ordered += sorted(k for k in all_keys if k not in ordered)
    ordered.append("_types")
    _atomic_write_csv(path, ordered, rows)


def _write_student_profiles(students, student_path):
    extra_keys = sorted({
        k for s in students for k in s.keys()
        if k not in _STUDENT_PROFILE_COLS and k != "role"
    })
    fieldnames = _STUDENT_PROFILE_COLS + extra_keys
    rows = []
    for s in students:
        row = {}
        for k in fieldnames:
            if k in s:
                text, _ = _encode_cell(s[k])
                row[k] = text
            else:
                row[k] = ""
        rows.append(row)
    _atomic_write_csv(student_path, fieldnames, rows)


def _match_op(val, op, target, exists):
    if op == "$in":
        return any(x in target for x in val) if isinstance(val, list) else val in target
    if op == "$nin":
        return not _match_op(val, "$in", target, exists)
    if op == "$ne":
        return val != target
    if op == "$regex":
        return isinstance(val, str) and re.search(target, val) is not None
    if op == "$exists":
        return exists == bool(target)
    if not exists or val is None:
        return False
    if op == "$gt":
        return val > target
    if op == "$gte":
        return val >= target
    if op == "$lt":
        return val < target
    if op == "$lte":
        return val <= target
    raise ValueError(f"Unsupported query operator: {op}")


def _matches(doc, flt):
    if not flt:
        return True
    for k, cond in flt.items():
        exists = k in doc
        val = doc.get(k)
        if isinstance(cond, dict) and any(str(op).startswith("$") for op in cond):
            for op, target in cond.items():
                if not _match_op(val, op, target, exists):
                    return False
        elif isinstance(val, list) and not isinstance(cond, list):
            if cond not in val:
                return False
        elif val != cond:
            return False
    return True


def _apply_update(doc, update):
    for op, payload in update.items():
        if op == "$set":
            for k, v in payload.items():
                doc[k] = copy.deepcopy(v)
        elif op == "$unset":
            for k in payload:
                doc.pop(k, None)
        elif op == "$inc":
            for k, v in payload.items():
                doc[k] = doc.get(k, 0) + v
        elif op == "$addToSet":
            for k, v in payload.items():
                arr = doc.setdefault(k, [])
                if v not in arr:
                    arr.append(copy.deepcopy(v))
        elif op == "$push":
            for k, v in payload.items():
                doc.setdefault(k, []).append(copy.deepcopy(v))
        else:
            raise ValueError(f"Unsupported update operator: {op}")


def _sort_docs(docs, sort_spec):
    for key, direction in reversed(sort_spec):
        reverse = direction == -1
        docs.sort(
            key=lambda d: (
                d.get(key) is None,
                str(d.get(key, "")) if not isinstance(d.get(key), (int, float)) else d.get(key),
            ),
            reverse=reverse,
        )
    return docs


class _Cursor:
    """Minimal PyMongo-compatible cursor supporting sort, limit, and iteration."""

    def __init__(self, docs):
        self._docs = docs
        self._sort = []
        self._limit = 0

    def sort(self, key_or_list, direction=1):
        if isinstance(key_or_list, list):
            self._sort.extend(key_or_list)
        else:
            self._sort.append((key_or_list, direction))
        return self

    def limit(self, n):
        self._limit = max(0, int(n))
        return self

    def __iter__(self):
        out = list(self._docs)
        if self._sort:
            _sort_docs(out, self._sort)
        if self._limit:
            out = out[:self._limit]
        return iter(out)


class _Collection:
    """Collection view backed by CsvDatabase."""

    def __init__(self, store, name):
        self._store = store
        self._name = name

    def find(self, flt=None):
        return _Cursor(self._store._query(self._name, flt))

    def find_one(self, flt=None, sort=None):
        docs = self._store._query(self._name, flt)
        if sort:
            _sort_docs(docs, sort)
        return docs[0] if docs else None

    def count_documents(self, flt=None):
        return len(self._store._query(self._name, flt))

    def insert_one(self, doc):
        return self._store._insert(self._name, doc)

    def replace_one(self, flt, replacement, upsert=False):
        return self._store._replace(self._name, flt, replacement, upsert=upsert)

    def update_one(self, flt, update, upsert=False):
        return self._store._update(self._name, flt, update, many=False, upsert=upsert)

    def update_many(self, flt, update):
        return self._store._update(self._name, flt, update, many=True, upsert=False)

    def delete_one(self, flt):
        return self._store._delete(self._name, flt, many=False)

    def delete_many(self, flt):
        return self._store._delete(self._name, flt, many=True)


class CsvDatabase:
    """Thread-safe PyMongo-like database persisted in hostelnexa_data.csv + student_profiles.csv."""

    def __init__(self, path, student_path=None):
        self.path = path
        self.student_path = student_path or os.path.join(
            os.path.dirname(os.path.abspath(path)), "student_profiles.csv"
        )
        self._lock = threading.RLock()
        self._cols = {}
        self._load()
        if self._cols.get("users") and not os.path.exists(self.student_path):
            with self._lock:
                self._save_student_profiles()

    def _load(self):
        with self._lock:
            self._cols = {}
            if not os.path.exists(self.path):
                return
            with open(self.path, "r", newline="", encoding="utf-8-sig") as f:
                for row in csv.DictReader(f):
                    col = (row.get("collection") or "").strip()
                    if not col:
                        continue
                    types = json.loads(row["_types"]) if row.get("_types") else {}
                    doc = {}
                    for k, raw in row.items():
                        if k in ("collection", "_types", None):
                            continue
                        if raw == "" and k not in types:
                            continue
                        doc[k] = _decode_cell(raw, types.get(k))
                    self._cols.setdefault(col, []).append(doc)

    def _save(self):
        _write_full_csv(self._cols, self.path)
        self._save_student_profiles()

    def _save_student_profiles(self):
        students = [d for d in self._cols.get("users", []) if d.get("role") == "student"]
        _write_student_profiles(students, self.student_path)

    def _query(self, col, flt):
        with self._lock:
            return [copy.deepcopy(d) for d in self._cols.get(col, []) if _matches(d, flt)]

    def _insert(self, col, doc):
        with self._lock:
            item = copy.deepcopy(doc)
            if "_id" not in item:
                item["_id"] = new_id("ID")
            self._cols.setdefault(col, []).append(item)
            self._save()
            return item["_id"]

    def _replace(self, col, flt, replacement, upsert=False):
        with self._lock:
            docs = self._cols.setdefault(col, [])
            for i, d in enumerate(docs):
                if _matches(d, flt):
                    item = copy.deepcopy(replacement)
                    if "_id" not in item and "_id" in d:
                        item["_id"] = d["_id"]
                    docs[i] = item
                    self._save()
                    return 1
            if upsert:
                item = copy.deepcopy(replacement)
                if "_id" not in item and isinstance(flt, dict) and "_id" in flt:
                    item["_id"] = flt["_id"]
                docs.append(item)
                self._save()
                return 1
            return 0

    def _update(self, col, flt, update, many=False, upsert=False):
        with self._lock:
            docs = self._cols.setdefault(col, [])
            matched = 0
            for d in docs:
                if _matches(d, flt):
                    _apply_update(d, update)
                    matched += 1
                    if not many:
                        break
            if matched == 0 and upsert:
                item = {k: copy.deepcopy(v) for k, v in (flt or {}).items() if not isinstance(v, dict)}
                _apply_update(item, update)
                if "_id" not in item:
                    item["_id"] = new_id("ID")
                docs.append(item)
                matched = 1
            if matched:
                self._save()
            return matched

    def _delete(self, col, flt, many=False):
        with self._lock:
            docs = self._cols.get(col, [])
            kept, removed = [], 0
            for d in docs:
                if _matches(d, flt) and (many or removed == 0):
                    removed += 1
                else:
                    kept.append(d)
            if removed:
                self._cols[col] = kept
                self._save()
            return removed

    def list_collection_names(self):
        with self._lock:
            return [c for c, docs in self._cols.items() if docs]

    def __getitem__(self, name):
        return _Collection(self, name)

    def __getattr__(self, name):
        if name.startswith("_"):
            raise AttributeError(name)
        return _Collection(self, name)


class _MongoSyncCollection:
    """PyMongo collection wrapper that mirrors writes to the CSV files immediately."""

    def __init__(self, store, col, name):
        self._store = store
        self._col = col
        self._name = name

    def __getattr__(self, attr):
        return getattr(self._col, attr)

    def insert_one(self, *a, **kw):
        r = self._col.insert_one(*a, **kw)
        self._store.sync_csv(self._name)
        return r

    def replace_one(self, *a, **kw):
        r = self._col.replace_one(*a, **kw)
        self._store.sync_csv(self._name)
        return r

    def update_one(self, *a, **kw):
        r = self._col.update_one(*a, **kw)
        self._store.sync_csv(self._name)
        return r

    def update_many(self, *a, **kw):
        r = self._col.update_many(*a, **kw)
        self._store.sync_csv(self._name)
        return r

    def delete_one(self, *a, **kw):
        r = self._col.delete_one(*a, **kw)
        self._store.sync_csv(self._name)
        return r

    def delete_many(self, *a, **kw):
        r = self._col.delete_many(*a, **kw)
        self._store.sync_csv(self._name)
        return r


class MongoSyncDatabase:
    """MongoDB database wrapper that immediately syncs hostelnexa_data.csv and student_profiles.csv."""

    def __init__(self, mongo_db, path, student_path=None):
        self._mongo = mongo_db
        self.path = path
        self.student_path = student_path or os.path.join(
            os.path.dirname(os.path.abspath(path)), "student_profiles.csv"
        )
        self._lock = threading.RLock()
        self.sync_csv()

    def sync_csv(self, changed_col=None):
        with self._lock:
            try:
                cols_dict = {
                    name: list(self._mongo[name].find())
                    for name in self._mongo.list_collection_names()
                }
                _write_full_csv(cols_dict, self.path)
                if changed_col in (None, "users"):
                    students = [
                        d for d in cols_dict.get("users", [])
                        if d.get("role") == "student"
                    ]
                    _write_student_profiles(students, self.student_path)
            except PermissionError:
                print(f"[DB] Warning: close {self.student_path} / {self.path} in Excel so CSV sync can write.")

    def list_collection_names(self):
        return self._mongo.list_collection_names()

    def __getitem__(self, name):
        return _MongoSyncCollection(self, self._mongo[name], name)

    def __getattr__(self, name):
        if name.startswith("_"):
            raise AttributeError(name)
        return _MongoSyncCollection(self, self._mongo[name], name)


def _connect():
    if os.getenv("CSV_DB_PATH"):
        print(f"[DB] Using single-CSV database at {CSV_PATH} (student profiles synced to {STUDENT_CSV_PATH})")
        return CsvDatabase(CSV_PATH, STUDENT_CSV_PATH), f"CSV ({os.path.basename(CSV_PATH)})"
    try:
        from pymongo import MongoClient
        c = MongoClient(MONGO_URL, serverSelectionTimeoutMS=1500)
        c.admin.command("ping")
        print(f"[DB] Connected to MongoDB ({DB_NAME}) with live CSV sync -> {STUDENT_CSV_PATH}")
        return MongoSyncDatabase(c[DB_NAME], CSV_PATH, STUDENT_CSV_PATH), f"MongoDB ({DB_NAME}) + CSV sync"
    except Exception:
        print(f"[DB] MongoDB not reachable -> using CSV database at {CSV_PATH} (student profiles synced to {STUDENT_CSV_PATH})")
        return CsvDatabase(CSV_PATH, STUDENT_CSV_PATH), f"CSV ({os.path.basename(CSV_PATH)})"


db, DB_MODE = _connect()


def lookup_student_csv(student):
    """Look up a student row from student_profiles.csv by _id, (college_id + student_id), or email."""
    path = getattr(db, "student_path", STUDENT_CSV_PATH)
    if not path or not os.path.exists(path) or not isinstance(student, dict):
        return {}
    sid = student.get("_id")
    cid = (student.get("college_id") or "").strip()
    roll = (student.get("roll") or student.get("student_id") or "").strip().upper()
    email = (student.get("email") or "").strip().lower()
    try:
        with open(path, "r", newline="", encoding="utf-8-sig") as f:
            for row in csv.DictReader(f):
                if sid and row.get("_id") == sid:
                    return row
                row_roll = row.get("student_id", "").strip().upper()
                row_cid = row.get("college_id", "").strip()
                if roll and row_roll == roll and (not cid or not row_cid or row_cid == cid):
                    return row
                if email and row.get("email", "").strip().lower() == email:
                    return row
    except Exception as e:
        print(f"[DB] Warning reading {path}: {e}")
    return {}


def new_id(prefix):
    return f"{prefix}-{uuid.uuid4().hex[:6].upper()}"
