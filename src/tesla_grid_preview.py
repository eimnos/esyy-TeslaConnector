"""Evaluate the grid limiter and dispatch changes when enabled."""
from datetime import datetime
import json
import logging
from pathlib import Path
from threading import Thread
import time

from src.tesla_grid_limit import GridChargeLimit
from src.tesla_charge_preference import ChargePreference
from src.tesla_grid_dispatch import ENABLE_FILE, dispatch

LOG = logging.getLogger("esyy_energy")
LIMITER = GridChargeLimit(min_amps=5, max_amps=15)
last_result = None
preference = ChargePreference()
sent_at = 0.0
worker = None
from src.tesla_surplus import Surplus
surplus = Surplus()


def send_solar(action, deadline, path, requested, controller, pref):
    accepted = dispatch(action, deadline, path, requested, solar=True)
    if action == "stop" and accepted:
        controller.pause = (requested, time.time())
    elif action == "start" and accepted:
        controller.pause = None
    elif type(action) is int and not accepted and pref.pending == action:
        pref.pending = None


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
    global last_result, preference, sent_at, worker, surplus
    enabled = tesla_path.with_name(ENABLE_FILE).is_file()
    try:
        tesla = json.loads(tesla_path.read_text(encoding="utf-8"))
        now = time.time()
        solar = tesla_path.with_name("solar-mode.enabled").is_file()
        if not solar or tesla.get("connection_state") != "connected":
            surplus = Surplus()
        result = ("hold", None) if solar else decide(grid, tesla, now, LIMITER)
        if tesla.get("connection_state") in ("disconnected", "away"):
            preference = ChargePreference()
        charge = tesla.get("grid_control") or {}
        requested = charge.get("requested_amps")
        requested_at = charge.get("requested_at")
        if (tesla.get("home_connected") is True and type(requested) is int
                and requested_at and 0 <= now - timestamp(requested_at) <= 90):
            previous = preference.ceiling
            if preference.pending is None or timestamp(requested_at) > sent_at:
                preference.observe(requested)
            if preference.ceiling != previous:
                LIMITER.headroom_since = None
                LOG.info("Tesla tetto utente: %s A", preference.ceiling)
            if solar:
                if enabled and preference.pending is None and (worker is None or not worker.is_alive()):
                    action = surplus.observe(grid, tesla, preference.ceiling, now)
                    if action is not None and now-sent_at >= 30:
                        deadline = min(timestamp(grid["sample_timestamp"])+18, timestamp(tesla["valid_until"]))
                        if type(action) is int:
                            preference.pending = action
                        sent_at = now
                        worker = Thread(target=send_solar, args=(action,deadline,tesla_path,requested,surplus,preference), daemon=True)
                        worker.start()
                return
            result = preference.bound(*result)
            action, amps = result
            if (enabled and action in ("reduce", "increase") and now - sent_at >= 30
                    and (worker is None or not worker.is_alive())
                    and abs(charge["amps"] - requested) <= 0.75
                    and 0 <= now - timestamp(charge["observed_at"]) <= 60):
                deadline = min(timestamp(grid["sample_timestamp"]) + 18, timestamp(tesla["valid_until"]))
                preference.pending = amps
                sent_at = now
                worker = Thread(target=dispatch, args=(amps, deadline, tesla_path, requested), daemon=True)
                worker.start()
        elif solar:
            surplus = Surplus()
        elif result[0] in ("reduce", "increase"):
            result = ("in attesa del limite impostato sulla Tesla", None)
    except (OSError, ValueError, TypeError, KeyError, AttributeError):
        surplus = Surplus()
        result = ("dati Tesla non disponibili", None)
    if result[0] not in ("hold", "reduce", "increase"):
        LIMITER.headroom_since = None
    if result != last_result:
        LOG.info("Tesla limite 6 kW, %s: %s (%s A)", "attivo" if enabled else "simulazione", *result)
        last_result = result
