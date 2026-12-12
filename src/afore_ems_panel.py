"""Publish EMS readings and process one confirmed EMS change at a time."""
from datetime import datetime, timezone
import json
import os
from pathlib import Path
import time

import requests

from src.afore_windows_secret import read_key, credential_path
from src.read_afore import create_client, close_client, load_config
from src.tesla_home import SUPABASE_ORIGIN

API = SUPABASE_ORIGIN + "/rest/v1/"
QUEUE = "energy_ems_requests"
SAMPLES = "afore_telemetry_samples"
SOURCE = "afore_ems_panel"


def now():
    return datetime.now(timezone.utc)


def request(session, method, table, params=None, body=None):
    response = session.request(method, API + table, params=params, json=body,
                               timeout=8, allow_redirects=False)
    if not 200 <= response.status_code < 300:
        raise RuntimeError(f"HTTP {response.status_code}")
    return response.json() if response.content else []


def read_settings(client):
    flags = client.read_holding_registers(206, 2)
    settings = client.read_holding_registers(2500, 17)
    if len(flags) != 2 or len(settings) != 17:
        raise ValueError("Incomplete EMS reading")
    holding = {**dict(enumerate(flags, 206)), **dict(enumerate(settings, 2500))}
    for start, count in [(2517, 8), (2525, 8), (2533, 8), (2548, 1)]:
        values = client.read_holding_registers(start, count)
        if len(values) != count:
            raise ValueError("Incomplete schedule")
        holding.update(enumerate(values, start))
    return holding


def solar_file():
    return credential_path().with_name("solar-mode.enabled")


def set_solar(snapshot, job):
    change = job["setting"]
    value = change.get("value")
    if (type(value) is not bool or not snapshot
            or datetime.fromisoformat(job["snapshot"]) != datetime.fromisoformat(snapshot["timestamp"])
            or not 0 <= (now()-datetime.fromisoformat(job["created_at"])).total_seconds() <= 60
            or not 0 <= (now()-datetime.fromisoformat(snapshot["timestamp"])).total_seconds() <= 180
            or solar_file().exists() == value):
        return "conflict"
    if value:
        if not solar_file().with_name("tesla-grid-control.enabled").is_file():
            return "conflict"
        solar_file().touch(exist_ok=False)
    else:
        solar_file().unlink()
    return "verified" if solar_file().exists() == value else "failed"


def publish(session, config):
    client = create_client(config)
    try:
        holding = read_settings(client)
    finally:
        close_client(client)
    stamp = now().isoformat()
    snapshot = {"timestamp": stamp, "holding": holding, "solar": solar_file().is_file()}
    request(session, "POST", SAMPLES, body={"source": SOURCE, "site_id": "esyy-home",
            "sample_timestamp": stamp, "sample": snapshot})
    return snapshot


BITS = (4, 5, 6, 16)
MASK = sum(1 << bit for bit in BITS)


def plan(h, change):
    """Return one contiguous write. Never accept arbitrary register addresses."""
    flags = h[206] << 16 | h[207]
    if flags & ~MASK != 11 or h[2500] not in (0, 1, 2):
        raise ValueError("Unknown configuration")
    kind, index, value = (change[k] for k in ("kind", "index", "value"))
    if type(index) is not int:
        raise ValueError("Invalid index")
    if kind == "mode" and index == 0 and type(value) is int and value in (0, 1, 2):
        return 2500, [value]
    if kind == "limit" and index in (2504, 2505, 2506, 2507, 2548) and type(value) is int:
        if not 0 <= value <= 1000 or index == 2506 and value < 150:
            raise ValueError("Invalid limit")
        if index == 2548 and value < h[2506] or index == 2506 and value > h[2548]:
            raise ValueError("Inconsistent SOC")
        return index, [value]
    if kind == "toggle" and 0 <= index < 4 and type(value) is bool:
        mask = 1 << BITS[index]
        flags = flags | mask if value else flags & ~mask
        if not value:
            return 206, [flags >> 16, flags & 65535]
        address, data = 206, [flags >> 16, flags & 65535]
        group = index
    elif kind == "slot" and 0 <= index < 16 and type(value) is list and len(value) == 2:
        address, data, group = 2509 + index * 2, value, index // 4
    else:
        raise ValueError("Unknown setting")
    proposed = {**h, **dict(enumerate(data, address))}
    intervals = []
    for g, bit in enumerate(BITS):
        if g != group and not flags & (1 << bit):
            continue
        count = 0
        for offset in range(2509 + g*8, 2517 + g*8, 2):
            start, end = proposed[offset], proposed[offset+1]
            if any(type(t) is not int or not 0 <= t < 24*256 or t % 256 >= 60 for t in (start, end)):
                raise ValueError("Invalid time")
            if start == end == 0:
                continue
            if end <= start or any(start < b and end > a for a, b in intervals):
                raise ValueError("Schedule conflict")
            intervals.append((start, end))
            count += 1
        if not count and flags & (1 << bit):
            raise ValueError("Empty active schedule")
    return address, data


def apply_change(client, snapshot, job):
    if not snapshot or datetime.fromisoformat(job["snapshot"]) != datetime.fromisoformat(snapshot["timestamp"]):
        return "conflict"
    current = read_settings(client)
    if current != snapshot["holding"] or not 0 <= (now()-datetime.fromisoformat(snapshot["timestamp"])).total_seconds() <= 180:
        return "conflict"
    try:
        change = job.get("setting")
        if change is None:
            change = dict(kind="toggle", index=0, value=job["enabled"])
        address, data = plan(current, change)
    except (ValueError, KeyError, TypeError):
        return "conflict"
    expected = {**current, **dict(enumerate(data, address))}
    if expected == current:
        return "conflict"
    versions = [client.read_input_registers(i, 1)[0] for i in (15, 20, 25, 30, 35)]
    if versions != [102, 101, 1205, 101, 163]:
        return "conflict"
    backup = Path("data") / f"afore_ems_{job['id']}.json"
    with backup.open("x", encoding="utf-8") as file:
        json.dump({"timestamp": now().isoformat(), "holding": current}, file)
    if (now() - datetime.fromisoformat(job["created_at"])).total_seconds() > 60:
        return "expired"
    if read_settings(client) != current:
        return "conflict"
    client.write_multiple_holding_registers(address, data)
    return "verified" if read_settings(client) == expected else "failed"


def run():
    os.environ.setdefault("COLLECTOR_SERIAL", "3544937241")
    config = load_config()
    session = requests.Session()
    session.headers["apikey"] = read_key()
    snapshot = None
    refresh = 0
    while True:
        try:
            if time.monotonic() >= refresh:
                snapshot = publish(session, config)
                refresh = time.monotonic() + 120
            jobs = request(session, "GET", QUEUE, {"status": "eq.pending", "limit": 1, "order": "created_at"})
            for job in jobs:
                where = {"id": "eq." + job["id"]}
                session.headers["Prefer"] = "return=representation"
                claimed = request(session, "PATCH", QUEUE, {**where, "status": "eq.pending"}, {"status": "processing"})
                session.headers.pop("Prefer", None)
                if not claimed:
                    continue
                status = "failed"
                refresh = 0
                try:
                    if (job.get("setting") or {}).get("kind") == "tesla":
                        status = set_solar(snapshot, job)
                    else:
                        client = create_client(config)
                        try:
                            status = apply_change(client, snapshot, job)
                        finally:
                            close_client(client)
                    snapshot = None
                finally:
                    request(session, "PATCH", QUEUE, where, {"status": status})
        except Exception as error:
            print(now(), type(error).__name__, flush=True)
        time.sleep(10)


if __name__ == "__main__":
    run()
