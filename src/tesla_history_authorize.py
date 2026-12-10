"""Renew authorization for read-only access to Tesla charging history."""
from datetime import datetime, timezone
import json

import requests

from src.afore_windows_secret import read_protected
from src.tesla_first_read import authorize, exchange_code
from src.tesla_home import FLEET_URL, HOME_SCOPE, collector_lock, save_token, store_path

HISTORY_SCOPE = f"{HOME_SCOPE} vehicle_charging_cmds"


def main():
    config = json.loads(read_protected(store_path()))
    code = authorize(config["client_id"], HISTORY_SCOPE)
    with collector_lock(), requests.Session() as session:
        config = json.loads(read_protected(store_path()))
        now = datetime.now(timezone.utc)
        token = exchange_code(session, config["client_id"], config["client_secret"], code, HISTORY_SCOPE)
        config["scope"] = HISTORY_SCOPE
        save_token(config, token, now)
        response = session.get(f"{FLEET_URL}/api/1/dx/charging/history",
                               params={"pageNo": 1, "pageSize": 5, "vin": config["vin"]},
                               headers={"Authorization": f"Bearer {token['access_token']}"},
                               timeout=15, allow_redirects=False)
        print(f"Storico ricariche Tesla: HTTP {response.status_code}.", flush=True)
        if response.ok:
            payload = response.json()
            print("Risposta storico ricevuta. Campi:", ", ".join(payload), flush=True)
        return 0 if response.ok else 1


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except (OSError, RuntimeError, TypeError, ValueError, KeyError) as error:
        print("Autorizzazione o lettura non riuscita:", type(error).__name__, flush=True)
        raise SystemExit(1)
