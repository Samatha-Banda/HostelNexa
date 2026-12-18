"""Authoritative IST (Asia/Kolkata, UTC+05:30) time synchronization & helpers.

Syncs against HTTPS Date response headers (Google / Cloudflare / Microsoft) so
hostel dates, attendance, billing, outpasses, and UI clocks always use accurate
IST even when the local PC or cloud server clock/timezone is off.
Falls back cleanly to system UTC -> IST when offline.
"""
from datetime import datetime, timedelta, timezone
from email.utils import parsedate_to_datetime
import os
import threading
import time
import requests

IST = timezone(timedelta(hours=5, minutes=30))
_SYNC_LOCK = threading.RLock()
_SYNC_UTC_EPOCH: float | None = None
_SYNC_MONO: float | None = None
_SYNC_SOURCE: str = "system-ist"
_LAST_ATTEMPT_MONO: float = 0.0
_RESYNC_SECONDS = 900  # re-sync every 15 minutes

_PROBE_URLS = (
    "https://www.google.com/generate_204",
    "https://www.cloudflare.com/",
)


def sync_time(force: bool = False) -> bool:
    """Attempt fast online UTC sync via HTTPS Date headers. Returns True on success."""
    global _SYNC_UTC_EPOCH, _SYNC_MONO, _SYNC_SOURCE, _LAST_ATTEMPT_MONO
    if os.getenv("HOSTELNEXA_DISABLE_TIME_SYNC") == "1":
        return False
    mono_now = time.monotonic()
    with _SYNC_LOCK:
        if not force and _LAST_ATTEMPT_MONO and (mono_now - _LAST_ATTEMPT_MONO) < _RESYNC_SECONDS:
            return _SYNC_UTC_EPOCH is not None
        _LAST_ATTEMPT_MONO = mono_now

    for url in _PROBE_URLS:
        try:
            t0 = time.monotonic()
            resp = requests.head(url, timeout=1.0, allow_redirects=False)
            hdr = resp.headers.get("Date")
            if not hdr:
                resp = requests.get(url, timeout=1.0, allow_redirects=False)
                hdr = resp.headers.get("Date")
            t1 = time.monotonic()
            if not hdr:
                continue
            dt = parsedate_to_datetime(hdr)
            if dt.tzinfo is None:
                dt = dt.replace(tzinfo=timezone.utc)
            utc_epoch = dt.astimezone(timezone.utc).timestamp() + ((t1 - t0) / 2.0)
            with _SYNC_LOCK:
                _SYNC_UTC_EPOCH = utc_epoch
                _SYNC_MONO = t1
                _SYNC_SOURCE = url.split("/")[2]
            return True
        except Exception:
            continue
    return False


def utc_epoch_now() -> float:
    with _SYNC_LOCK:
        if _SYNC_UTC_EPOCH is not None and _SYNC_MONO is not None:
            return _SYNC_UTC_EPOCH + (time.monotonic() - _SYNC_MONO)
    return datetime.now(timezone.utc).timestamp()


def now_ist_aware() -> datetime:
    return datetime.fromtimestamp(utc_epoch_now(), tz=timezone.utc).astimezone(IST)


def now_ist() -> datetime:
    """Naive datetime in IST (UTC+05:30) for seamless compatibility with existing ISO strings."""
    return now_ist_aware().replace(tzinfo=None)


def now_iso() -> str:
    return now_ist().isoformat(timespec="seconds")


def today_str() -> str:
    return now_ist().strftime("%Y-%m-%d")


def current_month_str() -> str:
    return now_ist().strftime("%Y-%m")


def weekday_str() -> str:
    return now_ist().strftime("%A")


def time_payload() -> dict:
    dt = now_ist_aware()
    return {
        "iso": dt.replace(tzinfo=None).isoformat(timespec="seconds"),
        "epoch_ms": int(dt.timestamp() * 1000),
        "date": dt.strftime("%Y-%m-%d"),
        "month": dt.strftime("%Y-%m"),
        "weekday": dt.strftime("%A"),
        "timezone": "Asia/Kolkata (IST)",
        "synced": _SYNC_UTC_EPOCH is not None,
        "source": _SYNC_SOURCE,
    }


def start_sync_loop():
    """Sync immediately once (non-blocking thread) and refresh periodically."""
    def _worker():
        sync_time(force=True)
        while True:
            time.sleep(_RESYNC_SECONDS)
            sync_time(force=True)

    t = threading.Thread(target=_worker, name="ist-time-sync", daemon=True)
    t.start()
