"""Publish read-only Tesla measurements only after checking position and cable locally."""

from __future__ import annotations

import argparse
import getpass
import json
import logging
import sys
import warnings
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
from logging.handlers import RotatingFileHandler
from math import asin, cos, isfinite, radians, sin, sqrt
from urllib.parse import quote

import requests

from src.afore_windows_secret import credential_path, read_key, read_protected, save_protected
from src.tesla_first_read import FLEET_URL, SCOPE, authorize, exchange_code, get_json, request_token, select_vehicle
from src.tesla_readonly_status import build_status_snapshot


HOME_SCOPE = f"{SCOPE} vehicle_location offline_access"
SOURCE = "tesla_home"
SUPABASE_ORIGIN = "https://xrwcfhcnflgqjodmpmwr.supabase.co"
POLL_MINUTES = 10
MAX_MEASUREMENT_AGE_SECONDS = 120
HOME_RADIUS_METRES = 60
LOG = logging.getLogger("tesla_home")


def store_path():
    return credential_path().with_name("tesla-home.dpapi")


def save_config(config: dict) -> None:
    save_protected(store_path(), json.dumps(config, allow_nan=False).encode("utf-8"))


@contextmanager
def collector_lock():
    import msvcrt

    lock_path = store_path().with_suffix(".lock")
    lock_path.parent.mkdir(parents=True, exist_ok=True)
    with lock_path.open("a+b") as lock:
        lock.seek(0)
        try:
            msvcrt.locking(lock.fileno(), msvcrt.LK_NBLCK, 1)
        except OSError as error:
            raise RuntimeError("Un'altra verifica Tesla è già in corso.") from error
        yield


def save_token(config: dict, token: dict, now: datetime) -> None:
    refresh = token.get("refresh_token")
    if not refresh:
        raise RuntimeError("Tesla non ha concesso il rinnovo dell'autorizzazione.")
    config.update(access_token=token["access_token"], refresh_token=refresh,
                  expires_at=now.timestamp() + int(token["expires_in"]))
    save_config(config)


def is_recent(timestamp, now: datetime, divisor: int) -> bool:
    return (type(timestamp) in (int, float)
            and -15 <= now.timestamp() - timestamp / divisor <= MAX_MEASUREMENT_AGE_SECONDS)


def observed_position(data: dict, now: datetime) -> tuple[float, float] | None:
    location = data.get("drive_state") or {}
    lat = location.get("latitude")
    lon = location.get("longitude")
    gps_time = location.get("gps_as_of")
    if (type(lat) in (int, float) and type(lon) in (int, float)
            and -90 <= lat <= 90 and -180 <= lon <= 180
            and type(gps_time) in (int, float) and 0 < gps_time <= now.timestamp() + 15):
        return lat, lon
    return None


def connected_cable(data: dict, now: datetime) -> bool:
    charge = data.get("charge_state") or {}
    cable = str(charge.get("conn_charge_cable") or "").strip().casefold()
    return (is_recent(charge.get("timestamp"), now, 1000)
            and cable in {"iec", "sae", "gb", "tesla", "nacs", "ccs", "tpc", "chademo"})


def at_home(home: tuple, point: tuple) -> bool:
    lat, lon = map(radians, home)
    other_lat, other_lon = map(radians, point)
    haversine = sin((other_lat - lat) / 2)**2 + cos(lat) * cos(other_lat) * sin((other_lon - lon) / 2)**2
    return 12_742_000 * asin(sqrt(min(1, haversine))) <= HOME_RADIUS_METRES


def charge_power(charge: dict, reported_kw: float | None) -> dict:
    voltage = charge.get("charger_voltage")
    current = charge.get("charger_actual_current")
    phases = charge.get("charger_phases")
    voltage = voltage if type(voltage) in (int, float) and isfinite(voltage) and voltage > 0 else None
    current = current if type(current) in (int, float) and isfinite(current) and current >= 0 else None
    single_phase_ac = type(phases) in (int, float) and phases == 1 and charge.get("fast_charger_present") is not True
    if single_phase_ac and voltage is not None and current is not None and (current > 0 or not reported_kw):
        power_w, method = voltage * current, "voltage_current_estimate"
    else:
        power_w = reported_kw * 1000 if reported_kw is not None else None
        method = "tesla" if power_w is not None else None
    return {"tesla_charge_power_w": power_w, "tesla_charge_power_method": method,
            "tesla_charge_voltage_v": voltage, "tesla_charge_current_a": current,
            "tesla_charge_phases": phases if type(phases) in (int, float) and phases in (1, 2, 3) else None}


def public_sample(data: dict, home: tuple, now: datetime) -> dict:
    charge = data.get("charge_state") or {}
    fresh = is_recent(charge.get("timestamp"), now, 1000)
    plugged = connected_cable(data, now)
    point = observed_position(data, now) if plugged else None
    state = "unknown"
    if point is not None:
        state = "connected" if at_home(home, point) else "away"
    elif fresh and not plugged and str(charge.get("charging_state") or "").casefold() == "disconnected":
        state = "disconnected"
    allowed = state == "connected"
    sample = {"schema_version": 1, "source": SOURCE, "sample_timestamp": now.isoformat(),
              "home_connected": allowed, "connection_state": state}
    if state in {"disconnected", "away"} and fresh:
        sample["observed_at"] = datetime.fromtimestamp(charge["timestamp"] / 1000, tz=timezone.utc).isoformat()
    if allowed:
        snapshot = build_status_snapshot({"vehicle_data": data})
        soc, kw = snapshot["battery_level"], snapshot["charger_power_kw"]
        charge_time = data["charge_state"]["timestamp"] / 1000
        sample["observed_at"] = datetime.fromtimestamp(charge_time, tz=timezone.utc).isoformat()
        sample["valid_until"] = (now + timedelta(minutes=POLL_MINUTES, seconds=15)).isoformat()
        sample["measurements"] = {
            "tesla_soc_pct": soc if soc is not None and isfinite(soc) and 0 <= soc <= 100 else None,
            **charge_power(data["charge_state"], kw),
        }
    return sample


def publish(sample: dict, key: str) -> None:
    try:
        from src.afore_live_snapshot import save_snapshot
        save_snapshot(credential_path().with_name("tesla-alert-latest.json"), sample)
    except (OSError, ValueError):
        LOG.warning("Copia locale per gli avvisi Tesla non disponibile.")
    response = requests.post(f"{SUPABASE_ORIGIN}/rest/v1/afore_telemetry_samples",
        params={"on_conflict": "site_id,source,sample_timestamp"},
        headers={"apikey": key, "Prefer": "resolution=ignore-duplicates,return=minimal"},
        json={"site_id": "esyy-home", "source": SOURCE,
              "sample_timestamp": sample["sample_timestamp"], "sample": sample},
        timeout=15, allow_redirects=False)
    if response.status_code not in {200, 201, 204}:
        raise RuntimeError(f"Invio Tesla a Supabase rifiutato (HTTP {response.status_code}).")


def charge_and_location(session: requests.Session, vehicle: dict) -> dict:
    if vehicle.get("state") != "online":
        return {}
    vin = quote(vehicle["vin"], safe="")
    endpoint = f"{FLEET_URL}/api/1/vehicles/{vin}/vehicle_data"
    response = session.get(endpoint, params={"endpoints": "charge_state"},
                           timeout=20, allow_redirects=False)
    if response.status_code == 408:
        return {}
    charge_data = get_json(response, "Stato cavo Tesla")["response"]
    if not connected_cable(charge_data, datetime.now(timezone.utc)):
        return charge_data

    response = session.get(endpoint,
                           params={"endpoints": "charge_state;drive_state;location_data"},
                           timeout=20, allow_redirects=False)
    if response.status_code == 408:
        return charge_data
    return get_json(response, "Stato cavo e posizione Tesla")["response"]


def enroll(session: requests.Session, client_id: str, previous: dict) -> tuple[dict, dict]:
    with warnings.catch_warnings():
        warnings.simplefilter("error", getpass.GetPassWarning)
        secret = getpass.getpass("Segreto del cliente Tesla (input nascosto): ").strip()
    if not secret:
        raise RuntimeError("Segreto cliente mancante.")
    code = authorize(client_id, HOME_SCOPE)
    token = exchange_code(session, client_id, secret, code, HOME_SCOPE)
    session.headers.update({"Authorization": f"Bearer {token['access_token']}"})
    vehicle = select_vehicle(session)
    config = {"client_id": client_id, "client_secret": secret, "vin": vehicle["vin"]}
    if previous.get("vin") == vehicle["vin"] and previous.get("home"):
        config["home"] = previous["home"]
    save_token(config, token, datetime.now(timezone.utc))
    print("Autorizzazione salvata e protetta su ESYY-PC.")
    return config, vehicle


def confirm_home() -> None:
    if input("La Tesla è ora collegata nel punto di ricarica di casa? Scrivi SI: ").strip().upper() != "SI":
        raise RuntimeError("Punto di ricarica non confermato.")


def set_home(config: dict, data: dict, now: datetime) -> None:
    if not connected_cable(data, now):
        raise RuntimeError("Tesla non ha confermato il cavo. Quando è online e collegata, riprova con --set-home.")
    home = observed_position(data, now)
    if home is None:
        raise RuntimeError("Posizione GPS assente nella risposta Tesla. Riprova con --set-home.")
    config["home"] = home
    save_config(config)


def poll(session: requests.Session, config: dict) -> dict:
    now = datetime.now(timezone.utc)
    if config["expires_at"] - now.timestamp() < 60:
        token = request_token(session, config["client_id"], config["client_secret"], config.get("scope", HOME_SCOPE),
                              grant_type="refresh_token", refresh_token=config["refresh_token"])
        save_token(config, token, now)
    session.headers.update({"Authorization": f"Bearer {config['access_token']}"})
    vin = quote(config["vin"], safe="")
    status = session.get(f"{FLEET_URL}/api/1/vehicles/{vin}", timeout=20, allow_redirects=False)
    vehicle = {**get_json(status, "Stato veicolo Tesla")["response"], "vin": config["vin"]}
    return charge_and_location(session, vehicle)


def run(client_id: str | None, mark_home: bool = False) -> None:
    stored = read_protected(store_path())
    if not stored and not client_id:
        if mark_home:
            raise RuntimeError("Autorizza prima l'app con --configure.")
        return
    config = json.loads(stored) if stored else {}
    if not (client_id or mark_home or config.get("home")):
        return
    key = read_key()
    if not key or not key.startswith("sb_secret_"):
        raise RuntimeError("Chiave Supabase dell'impianto non disponibile per questo utente Windows.")
    with requests.Session() as session:
        if client_id:
            config, vehicle = enroll(session, client_id, config)
            confirm_home()
            data = charge_and_location(session, vehicle)
        else:
            if mark_home:
                confirm_home()
            try:
                data = poll(session, config)
            except (RuntimeError, ValueError, requests.RequestException):
                if config.get("home"):
                    publish(public_sample({}, tuple(config["home"]), datetime.now(timezone.utc)), key)
                raise
    now = datetime.now(timezone.utc)
    if client_id or mark_home:
        set_home(config, data, now)
    sample = public_sample(data, tuple(config["home"]), now)
    publish(sample, key)
    message = "Tesla a casa e collegata: misure inviate." if sample["home_connected"] else "Tesla: condizioni non confermate. Misure nascoste."
    LOG.info(message)
    if client_id or mark_home:
        print(message)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    actions = parser.add_mutually_exclusive_group()
    actions.add_argument("--configure", metavar="CLIENT_ID", help="Authorize and mark the current charging location as home.")
    actions.add_argument("--set-home", action="store_true", help="Mark the charging location using the saved authorization.")
    args = parser.parse_args()
    interactive = args.configure or args.set_home
    if not interactive:
        path = credential_path().with_name("tesla-home.log")
        path.parent.mkdir(parents=True, exist_ok=True)
        handler = RotatingFileHandler(path, maxBytes=200_000, backupCount=1, encoding="utf-8")
        handler.setFormatter(logging.Formatter("%(asctime)s %(levelname)s %(message)s"))
        LOG.addHandler(handler)
        LOG.setLevel(logging.INFO)
    try:
        with collector_lock():
            run(args.configure, args.set_home)
    except RuntimeError as error:
        if interactive:
            print(error, file=sys.stderr)
        else:
            LOG.warning("%s", error)
        return 1
    except (OSError, EOFError, ValueError, KeyError, TypeError, getpass.GetPassWarning, requests.RequestException):
        message = "Verifica Tesla non riuscita. Controlla rete, consenso e configurazione locale."
        if interactive:
            print(message, file=sys.stderr)
        else:
            LOG.warning(message)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
