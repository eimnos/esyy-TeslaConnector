"""Publish EMS readings and process one confirmed AC schedule change at a time."""
from datetime import datetime, timezone
import json
import os
from pathlib import Path
import time

import requests

from src.afore_windows_secret import read_key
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
    return {**dict(enumerate(flags, 206)), **dict(enumerate(settings, 2500))}


def publish(session, config):
    client = create_client(config)
    try:
        holding = read_settings(client)
    finally:
        close_client(client)
    stamp = now().isoformat()
    snapshot = {"timestamp": stamp, "holding": holding}
    request(session, "POST", SAMPLES, body={"source": SOURCE, "site_id": "esyy-home",
            "sample_timestamp": stamp, "sample": snapshot})
    return snapshot


def apply_change(client, snapshot, job):
    if not snapshot or datetime.fromisoformat(job["snapshot"]) != datetime.fromisoformat(snapshot["timestamp"]):
        return "conflict"
    current = read_settings(client)
    if current != snapshot["holding"] or current[206] != 0 or current[207] not in (11, 27) or current[2500] != 0:
        return "conflict"
    if type(job["enabled"]) is not bool or bool(current[207] & 16) == job["enabled"]:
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
    expected = {**current, 207: current[207] ^ 16}
    client.write_multiple_holding_registers(206, [current[206], expected[207]])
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
                    client = create_client(config)
                    try:
                        status = apply_change(client, snapshot, job)
                    finally:
                        close_client(client)
                finally:
                    request(session, "PATCH", QUEUE, where, {"status": status})
        except Exception as error:
            print(now(), type(error).__name__, flush=True)
        time.sleep(10)


if __name__ == "__main__":
    run()
