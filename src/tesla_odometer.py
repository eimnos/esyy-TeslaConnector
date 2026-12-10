"""Store a Tesla odometer observation for the Energy ledger without waking the car."""
from datetime import datetime, timezone
import json
import logging
from logging.handlers import RotatingFileHandler
from math import isfinite
from urllib.parse import quote

import requests

from src.afore_windows_secret import credential_path, read_key, read_protected
from src.tesla_home import (
    FLEET_URL, HOME_SCOPE, SUPABASE_ORIGIN, collector_lock, request_token, save_token, store_path,
)

SOURCE = "tesla_odometer"
MILES_TO_KM = 1.609344
LOG = logging.getLogger("tesla_odometer")


def parse_odometer(response):
    if not response.ok:
        return None
    state = (response.json().get("response") or {}).get("vehicle_state") or {}
    miles = state.get("odometer")
    timestamp = state.get("timestamp")
    if type(miles) not in (int, float) or not isfinite(miles) or miles < 0:
        return None
    if type(timestamp) not in (int, float) or not isfinite(timestamp):
        return None
    now = datetime.now(timezone.utc)
    age = now.timestamp() - timestamp / 1000
    if not -15 <= age <= 7 * 86400:
        return None
    at = datetime.fromtimestamp(timestamp / 1000, tz=timezone.utc).isoformat()
    return {"schema_version": 1, "source": SOURCE, "sample_timestamp": at,
            "odometer_km": round(miles * MILES_TO_KM, 3)}


def collect():
    key = read_key()
    if not key:
        raise RuntimeError("Credenziale ESYY Energy non disponibile")
    with collector_lock(), requests.Session() as session:
        config = json.loads(read_protected(store_path()))
        now = datetime.now(timezone.utc)
        if config["expires_at"] <= now.timestamp() + 60:
            token = request_token(session, config["client_id"], config["client_secret"], config.get("scope", HOME_SCOPE),
                                  grant_type="refresh_token", refresh_token=config["refresh_token"])
            save_token(config, token, now)
        session.headers["Authorization"] = "Bearer " + config["access_token"]
        base = f"{FLEET_URL}/api/1/vehicles/{quote(config['vin'], safe='')}"
        response = session.get(base + "/vehicle_data_cached", timeout=12, allow_redirects=False)
        sample = parse_odometer(response)
        if sample is None:
            status = session.get(base, timeout=12, allow_redirects=False)
            status.raise_for_status()
            if status.json()["response"].get("state") != "online":
                LOG.info("Contachilometri non disponibile: Tesla offline, nessun risveglio richiesto.")
                return
            response = session.get(base + "/vehicle_data", params={"endpoints": "vehicle_state"},
                                   timeout=12, allow_redirects=False)
            sample = parse_odometer(response)
    if sample is None:
        LOG.warning("Tesla non ha restituito un contachilometri con data valida (HTTP %s).", response.status_code)
        return
    result = requests.post(f"{SUPABASE_ORIGIN}/rest/v1/afore_telemetry_samples",
                           params={"on_conflict": "site_id,source,sample_timestamp"},
                           headers={"apikey": key, "Prefer": "resolution=ignore-duplicates,return=minimal"},
                           json={"site_id": "esyy-home", "source": SOURCE,
                                 "sample_timestamp": sample["sample_timestamp"], "sample": sample},
                           timeout=12, allow_redirects=False)
    result.raise_for_status()
    LOG.info("Contachilometri salvato: %s", sample["sample_timestamp"])


def main():
    path = credential_path().with_name("tesla-odometer.log")
    path.parent.mkdir(parents=True, exist_ok=True)
    handler = RotatingFileHandler(path, maxBytes=150_000, backupCount=2, encoding="utf-8")
    handler.setFormatter(logging.Formatter("%(asctime)s %(levelname)s %(message)s"))
    LOG.setLevel(logging.INFO)
    LOG.addHandler(handler)
    try:
        collect()
    except (OSError, RuntimeError, TypeError, ValueError, KeyError) as error:
        LOG.error("Lettura contachilometri fallita: %s", type(error).__name__)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
