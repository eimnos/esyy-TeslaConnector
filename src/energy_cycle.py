"""Bounded acquisition for the scheduled ESYY telemetry worker."""
import logging
import os
import time
from concurrent.futures import Future, ThreadPoolExecutor, wait
from datetime import datetime, timezone

from src.afore_diagnostics import archive
from src.afore_live_snapshot import (enqueue_snapshot, save_snapshot, snapshot_payload,
                                     observe_grid, credential_path)
from src.energy_diagnostics import grid_quality, record
from src.shelly_climate import read_climate
from src.shelly_jaecoo import read_jaecoo

LOG = logging.getLogger("esyy_energy")
_pool = ThreadPoolExecutor(max_workers=4, thread_name_prefix="energy")
_jobs = {}


def start(name, fn, *args):
    old = _jobs.get(name)
    if old and not old.done():
        LOG.warning("%s: lettura precedente ancora in corso", name)
        return None
    _jobs[name] = _pool.submit(fn, *args)
    return _jobs[name]


def inverter(reader, register, deadline, ready):
    try:
        for attempt in (1, 2):
            try:
                sample = reader.read_snapshot()
                break
            except Exception as exc:
                LOG.warning("Afore potenza tentativo %d: %s", attempt, type(exc).__name__)
                reader.close()
                if attempt == 2 or time.monotonic() >= deadline-2:
                    return None
                time.sleep(.15)
        battery = None
        grid = {}
        if time.monotonic() < deadline-2:
            try:
                battery = reader.read_battery()
            except Exception as exc:
                LOG.warning("Afore batteria: %s", type(exc).__name__)
        if battery is not None and time.monotonic() < deadline-2:
            grid = grid_quality(reader)
            if not grid:
                LOG.warning("Afore tensione non disponibile")
        result = snapshot_payload(sample, register, battery)
        result["measurements"].update(grid, afore_attempts=attempt)
        ready.set_result(result)
        if grid:
            row = archive(reader._client, grid)
            if not row or row["missing"]:
                LOG.warning("Afore diagnostica incompleta: %s", row and row["missing"])
    except Exception:
        LOG.exception("Afore: errore durante la raccolta")
    finally:
        if not ready.done():
            ready.set_result(None)
        reader.close()


def run_cycle(reader, output, register, queue):
    stamp = datetime.now(timezone.utc).isoformat()
    deadline = time.monotonic()+6.5
    jobs = {
        "jaecoo": start("jaecoo", read_jaecoo, output.with_name("jaecoo_shelly.json")),
        "clima": start("clima", read_climate, output.with_name("climate_shelly.json")),
    }
    ready = Future()
    if start("afore", inverter, reader, register, deadline, ready):
        jobs["afore"] = ready
    try:
        from src.rhoss import begin_sample
        rhoss = begin_sample(output)
    except Exception:
        LOG.exception("Rhoss: avvio non disponibile")
        rhoss = None
    wait([f for f in jobs.values() if f], timeout=max(0,deadline-time.monotonic()))
    results = {}
    for name, f in jobs.items():
        try:
            if f and f.done():
                results[name] = f.result()
            if not results.get(name):
                LOG.warning("%s: campione assente", name)
        except Exception as exc:
            LOG.warning("%s: %s", name, type(exc).__name__)
    payload = results.get("afore")
    valid = bool(payload)
    if not valid:
        payload = dict(source="afore_solarman_v5", schema_version=1,
                       sample_timestamp=stamp, measurements={}, mapping={"pv_register":register})
    m = payload["measurements"]
    for name in ("jaecoo","clima"):
        m.update(results.get(name) or {})
    try:
        from src.rhoss import finish_sample
        finish_sample(rhoss, payload)
    except Exception:
        LOG.exception("Rhoss: campione omesso")
    record(output, payload, queue, enqueue_snapshot)
    enqueue_snapshot(queue, payload)
    save_snapshot(output, payload)
    if valid and m.get("grid_import_w") is not None and os.name == "nt":
        observe_grid(payload, credential_path().with_name("tesla-alert-latest.json"))
    return payload["sample_timestamp"]
