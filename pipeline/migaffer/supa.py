"""Tiny Supabase (PostgREST) client for the `fpl` schema. Service key: jobs only."""
from __future__ import annotations

import json
import os
from datetime import datetime, timezone
from typing import Any, Iterable

import requests

SCHEMA = "fpl"


class Supa:
    def __init__(self, url: str | None = None, key: str | None = None):
        base = (url or os.environ["SUPABASE_URL"]).rstrip("/")
        base = base.removesuffix("/rest/v1")  # accept the project URL with or without the REST path
        self.url = base + "/rest/v1/"
        key = key or os.environ.get("SUPABASE_SERVICE_ROLE_KEY") or os.environ["SUPABASE_SECRET_KEY"]
        self.h = {"apikey": key, "Content-Type": "application/json",
                  "Accept-Profile": SCHEMA, "Content-Profile": SCHEMA}
        if key.startswith("eyJ"):  # legacy JWT service_role key
            self.h["Authorization"] = f"Bearer {key}"
        self.s = requests.Session()

    def select(self, table: str, query: str = "select=*") -> list[dict]:
        r = self.s.get(self.url + f"{table}?{query}", headers=self.h, timeout=30)
        r.raise_for_status()
        return r.json()

    def upsert(self, table: str, rows: Iterable[dict], on_conflict: str = "id", chunk: int = 500) -> int:
        rows = list(rows)
        h = self.h | {"Prefer": "resolution=merge-duplicates,return=minimal"}
        for i in range(0, len(rows), chunk):
            r = self.s.post(self.url + f"{table}?on_conflict={on_conflict}", headers=h,
                            data=json.dumps(rows[i:i + chunk], default=str), timeout=60)
            if r.status_code >= 300:
                raise RuntimeError(f"upsert {table}: {r.status_code} {r.text[:300]}")
        return len(rows)

    def insert(self, table: str, row: dict, returning: bool = True) -> Any:
        h = self.h | {"Prefer": "return=representation" if returning else "return=minimal"}
        r = self.s.post(self.url + table, headers=h, data=json.dumps(row, default=str), timeout=30)
        r.raise_for_status()
        return r.json()[0] if returning else None

    def update(self, table: str, match: str, values: dict) -> None:
        h = self.h | {"Prefer": "return=minimal"}
        r = self.s.patch(self.url + f"{table}?{match}", headers=h, data=json.dumps(values, default=str), timeout=30)
        r.raise_for_status()

    def set_meta(self, key: str, value: Any) -> None:
        self.upsert("meta", [{"key": key, "value": value, "updated_at": datetime.now(timezone.utc).isoformat()}], on_conflict="key")
