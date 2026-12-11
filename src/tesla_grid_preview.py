"""Evaluate the grid limiter with live samples, without vehicle commands."""
from datetime import datetime
import json
import logging
from pathlib import Path
import time

from src.tesla_grid_limit import GridChargeLimit

LOG = logging.getLogger("esyy_energy")
LIMITER = GridChargeLimit(min_amps=5, max_amps=15)
last_result = None


def timestamp(value):
    parsed = datetime.fromisoformat(value)
    if parsed.tzinfo is None:
        raise ValueError("Missing timezone")
    return parsed.timestamp()


def decide(grid, tesla, now, limiter):
    grid_values = grid["measurements"]
    charge = tesla.get("grid_control") or {}
    if not charge or not timestamp(tesla["valid_until"]) >= now:
        return "dati Tesla non verificati", None
    result = limiter.observe(
        now=now,
        grid_at=timestamp(grid["sample_timestamp"]),
        tesla_at=timestamp(charge["observed_at"]),
        grid_import_w=grid_values.get("grid_import_w"),
        grid_export_w=grid_values.get("grid_export_w"),
        current_amps=charge.get("amps"),
        voltage=charge.get("voltage"),
        phases=charge.get("phases"),
        home_connected=tesla.get("home_connected"),
        charging=charge.get("charging"),
    )
    return result.action, result.target_amps


def observe_grid(grid, tesla_path: Path):
    global last_result
    try:
        tesla = json.loads(tesla_path.read_text(encoding="utf-8"))
        result = decide(grid, tesla, time.time(), LIMITER)
    except (OSError, ValueError, TypeError, KeyError, AttributeError):
        result = ("dati Tesla non disponibili", None)
    if result[0] not in ("hold", "reduce", "increase"):
        LIMITER.headroom_since = None
    if result != last_result:
        LOG.info("Tesla limite 6 kW, simulazione: %s (%s A)", *result)
        last_result = result
