"""Polite client for the public FPL API.

The FPL API is unofficial, so we:
- send a clear User-Agent,
- wait between requests (MIN_INTERVAL seconds),
- cache responses on disk (TTL per call),
- retry carefully on 429 / 5xx with exponential backoff, honouring Retry-After.
"""
from __future__ import annotations

import hashlib
import json
import os
import time
from pathlib import Path
from typing import Any

import requests

BASE_URL = "https://fantasy.premierleague.com/api/"
USER_AGENT = "MiGaffer/0.1 (personal FPL assistant; low-volume, cached)"
MIN_INTERVAL = float(os.environ.get("FPL_MIN_INTERVAL", "1.5"))
MAX_RETRIES = 4


class FplClient:
    def __init__(self, cache_dir: str | Path | None = None, session: requests.Session | None = None):
        self.cache_dir = Path(cache_dir or os.environ.get("FPL_CACHE_DIR", ".fpl_cache"))
        self.cache_dir.mkdir(parents=True, exist_ok=True)
        self.session = session or requests.Session()
        self.session.headers.update({"User-Agent": USER_AGENT, "Accept": "application/json"})
        self._last_request = 0.0

    def _cache_path(self, path: str) -> Path:
        key = hashlib.sha1(path.encode()).hexdigest()[:16]
        safe = "".join(ch if ch.isalnum() or ch in "-_" else "_" for ch in path.strip("/"))[:60]
        return self.cache_dir / f"{safe}__{key}.json"

    def get(self, path: str, ttl: float = 3600) -> Any:
        """GET `path` (relative to the API root). `ttl` seconds; ttl<0 means cache forever."""
        cp = self._cache_path(path)
        if cp.exists():
            age = time.time() - cp.stat().st_mtime
            if ttl < 0 or age < ttl:
                return json.loads(cp.read_text(encoding="utf-8"))

        url = BASE_URL + path.lstrip("/")
        delay = 5.0
        for attempt in range(MAX_RETRIES + 1):
            wait = MIN_INTERVAL - (time.time() - self._last_request)
            if wait > 0:
                time.sleep(wait)
            self._last_request = time.time()
            try:
                r = self.session.get(url, timeout=30)
            except requests.RequestException:
                if attempt == MAX_RETRIES:
                    raise
                time.sleep(delay)
                delay *= 2
                continue
            if r.status_code == 200:
                data = r.json()
                cp.write_text(json.dumps(data), encoding="utf-8")
                return data
            if r.status_code in (429, 500, 502, 503, 504) and attempt < MAX_RETRIES:
                retry_after = r.headers.get("Retry-After")
                time.sleep(float(retry_after) if retry_after and retry_after.isdigit() else delay)
                delay *= 2
                continue
            # The game is updating ("The game is being updated.") or a hard error.
            if cp.exists():  # fall back to stale cache rather than failing
                return json.loads(cp.read_text(encoding="utf-8"))
            r.raise_for_status()
        raise RuntimeError(f"FPL request failed: {url}")

    # Convenience wrappers
    def bootstrap(self, ttl: float = 3600) -> dict:
        return self.get("bootstrap-static/", ttl)

    def fixtures(self, ttl: float = 3600) -> list:
        return self.get("fixtures/", ttl)

    def live(self, gw: int, ttl: float = 300) -> dict:
        return self.get(f"event/{gw}/live/", ttl)

    def element_summary(self, element_id: int, ttl: float = 6 * 3600) -> dict:
        return self.get(f"element-summary/{element_id}/", ttl)

    def entry(self, entry_id: int, ttl: float = 600) -> dict:
        return self.get(f"entry/{entry_id}/", ttl)

    def entry_history(self, entry_id: int, ttl: float = 600) -> dict:
        return self.get(f"entry/{entry_id}/history/", ttl)

    def entry_transfers(self, entry_id: int, ttl: float = 600) -> list:
        return self.get(f"entry/{entry_id}/transfers/", ttl)

    def entry_picks(self, entry_id: int, gw: int, ttl: float = 600) -> dict:
        return self.get(f"entry/{entry_id}/event/{gw}/picks/", ttl)
