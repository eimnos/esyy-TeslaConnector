"""Collect Afore measurements into a local JSON snapshot."""
from __future__ import annotations

import argparse
import json
import os
import sqlite3
import sys
import tempfile
import time
from pathlib import Path

from src.afore_reader import AforeBattery, AforeReader, AforeSnapshot
from src.config import load_config
from src.energy_diagnostics import grid_quality, record
from src.shelly_jaecoo import read_jaecoo
from src.shelly_climate import read_climate
from src.afore_windows_secret import credential_path
from src.tesla_grid_preview import observe_grid


def snapshot_payload(
    sample: AforeSnapshot, pv_register: int, battery: AforeBattery | None = None
) -> dict:
    return {
        "schema_version": 1,
        "sample_timestamp": sample.timestamp_utc,
        "source": "afore_solarman_v5",
        "measurements": {
            "pv_power_w": sample.pv_power_w,
            "load_power_w": sample.load_power_w,
            "battery_soc_pct": battery.soc_pct if battery else None,
            "battery_power_w": battery.power_w if battery else None,
            "grid_power_raw_w": sample.grid_power_raw_w,
            "grid_import_w": None if sample.grid_sign_unknown else sample.grid_import_w,
            "grid_export_w": None if sample.grid_sign_unknown else sample.grid_export_w,
        },
        "mapping": {
            "pv_register": pv_register,
            "pv_registers": [557, 560] if pv_register == 560 else [pv_register],
            "pv_status": "candidate",
            "grid_sign_mode": sample.grid_sign_mode,
        },
    }



def enqueue_snapshot(path: Path, payload: dict) -> None:
    encoded = json.dumps(payload, allow_nan=False, separators=(",", ":"), sort_keys=True)
    path.parent.mkdir(parents=True, exist_ok=True)
    connection = sqlite3.connect(path)
    try:
        with connection:
            connection.execute("""
                CREATE TABLE IF NOT EXISTS pending_samples (
                    source TEXT NOT NULL,
                    sample_timestamp TEXT NOT NULL,
                    payload TEXT NOT NULL,
                    PRIMARY KEY (source, sample_timestamp)
                )
            """)
            connection.execute("""
                INSERT INTO pending_samples (source, sample_timestamp, payload)
                VALUES (?, ?, ?)
                ON CONFLICT (source, sample_timestamp) DO NOTHING
            """, (payload["source"], payload["sample_timestamp"], encoded))
    finally:
        connection.close()


def save_snapshot(path: Path, payload: dict) -> None:
    encoded = json.dumps(payload, allow_nan=False, indent=2) + "\n"
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = None
    try:
        with tempfile.NamedTemporaryFile(
            mode="w", encoding="utf-8", dir=path.parent, delete=False
        ) as handle:
            temporary = Path(handle.name)
            handle.write(encoded)
        os.replace(temporary, path)
    finally:
        if temporary is not None:
            temporary.unlink(missing_ok=True)


def collect_once(
    reader: AforeReader, output: Path, pv_register: int, queue: Path | None
) -> str:
    try:
        sample = reader.read_snapshot()
        try:
            battery = reader.read_battery()
        except (ValueError, RuntimeError, OSError):
            battery = None
        quality = grid_quality(reader) if queue is not None else {}
    finally:
        reader.close()
    payload = snapshot_payload(sample, pv_register, battery)
    if queue is not None:
        payload["measurements"].update(read_jaecoo(output.with_name("jaecoo_shelly.json")))
        payload["measurements"].update(read_climate(output.with_name("climate_shelly.json")))
        payload["measurements"].update(quality)
        try:
            from src.rhoss import append_sample
            append_sample(output, payload)
        except Exception:
            import logging
            logging.exception("Rhoss: campione omesso")
        record(output, payload, queue, enqueue_snapshot)
        enqueue_snapshot(queue, payload)
    save_snapshot(output, payload)
    if queue is not None and os.name == "nt":
        observe_grid(payload, credential_path().with_name("tesla-alert-latest.json"))
    return sample.timestamp_utc


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, default=Path("data/afore_latest.json"))
    parser.add_argument("--interval-seconds", type=int, help="Poll at this interval instead of taking one sample.")
    parser.add_argument("--queue", type=Path, help="Keep each pending sample in this local SQLite database.")
    parser.add_argument("--samples", type=int, help="Stop after this many acquisition attempts.")
    args = parser.parse_args()
    if args.queue is not None and args.queue.resolve() == args.output.resolve():
        parser.error("--queue and --output must be different files")
    if args.interval_seconds is not None and args.interval_seconds < 10:
        parser.error("--interval-seconds must be at least 10")
    if args.samples is not None and (args.samples < 1 or args.interval_seconds is None):
        parser.error("--samples needs a positive count and --interval-seconds")

    try:
        config = load_config()
    except (ValueError, OSError) as exc:
        print(f"Configuration error: {exc}", file=sys.stderr)
        return 2

    reader = AforeReader(config)
    failed = False
    attempts = 0
    try:
        while True:
            started = time.monotonic()
            attempts += 1
            try:
                timestamp = collect_once(reader, args.output, config.afore_pv_power_register, args.queue)
                print(f"Afore snapshot saved at {timestamp}", flush=True)
            except Exception as exc:
                failed = True
                print(f"Afore snapshot failed: {type(exc).__name__}: {exc}", file=sys.stderr, flush=True)
            if args.interval_seconds is None or attempts == args.samples:
                return int(failed)
            elapsed = time.monotonic() - started
            time.sleep(args.interval_seconds - elapsed if elapsed < args.interval_seconds else args.interval_seconds)
    except KeyboardInterrupt:
        return 130


if __name__ == "__main__":
    raise SystemExit(main())
