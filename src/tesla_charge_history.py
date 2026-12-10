"""Import invoices-backed sessions available in Tesla Fleet API."""
from datetime import datetime, timezone
from hashlib import sha256
import json
import logging
from logging.handlers import RotatingFileHandler
from math import isfinite
from zoneinfo import ZoneInfo

import requests

from src.afore_windows_secret import credential_path, read_key, read_protected
from src.tesla_history_authorize import HISTORY_SCOPE
from src.tesla_home import (
    FLEET_URL, SUPABASE_ORIGIN, collector_lock, request_token, save_token, store_path,
)

SOURCE = "tesla_charge_history"
LOG = logging.getLogger(SOURCE)
USAGE_FIELDS = ("usageBase", "usageTier1", "usageTier2", "usageTier3", "usageTier4")


def valid_number(value):
    return type(value) in (int, float) and isfinite(value) and value >= 0


def normalize(session, vin):
    start = datetime.fromisoformat(session["chargeStartDateTime"])
    if start.tzinfo is None:
        raise ValueError("Charging session is missing its time zone")
    stamp = start.astimezone(timezone.utc).isoformat()
    fees = session.get("fees") or []
    quantities = [fee[k] for fee in fees
                  if fee.get("feeType") == "CHARGING" and fee.get("uom", "").casefold() == "kwh"
                  for k in USAGE_FIELDS if valid_number(fee.get(k))]
    if not quantities:
        return None
    euro_amounts = [fee.get("totalDue") for fee in fees if fee.get("currencyCode") == "EUR"]
    cost = sum(euro_amounts) if len(euro_amounts) == len(fees) and all(map(valid_number, euro_amounts)) else None
    identifier = sha256(f"{vin}:{stamp}".encode()).hexdigest()[:32]
    return {"schema_version": 1, "source": SOURCE, "sample_timestamp": stamp,
            "id": "tesla-" + identifier, "date": start.astimezone(ZoneInfo("Europe/Rome")).date().isoformat(),
            "place": session.get("siteLocationName") or "Supercharger Tesla",
            "kwh": round(sum(quantities), 4), "cost": round(cost, 2) if cost is not None else None}


def collect():
    key = read_key()
    if not key:
        raise RuntimeError("Credenziale ESYY Energy non disponibile")
    rows = {}
    with collector_lock(), requests.Session() as session:
        cfg = json.loads(read_protected(store_path()))
        now = datetime.now(timezone.utc)
        if cfg["expires_at"] <= now.timestamp() + 60:
            token = request_token(session, cfg["client_id"], cfg["client_secret"], HISTORY_SCOPE,
                                  grant_type="refresh_token", refresh_token=cfg["refresh_token"])
            cfg["scope"] = HISTORY_SCOPE
            save_token(cfg, token, now)
        session.headers["Authorization"] = "Bearer " + cfg["access_token"]
        page_size = 50
        for page in range(1, 101):
            response = session.get(FLEET_URL + "/api/1/dx/charging/history",
                                   params={"vin": cfg["vin"], "pageNo": page, "pageSize": page_size},
                                   timeout=15, allow_redirects=False)
            response.raise_for_status()
            payload = response.json()
            source = payload["data"]
            total = payload["totalResults"]
            if not isinstance(source, list) or type(total) is not int:
                raise ValueError("Unexpected charging history")
            if not source:
                if (page - 1) * page_size < total:
                    raise ValueError("Incomplete charging history")
                break
            for raw in source:
                row = normalize(raw, cfg["vin"])
                if row is not None:
                    rows[row["id"]] = row
            if page * page_size >= total:
                break
        else:
            raise RuntimeError("Charging history page limit exceeded")
    if rows:
        result = requests.post(SUPABASE_ORIGIN + "/rest/v1/afore_telemetry_samples",
                               params={"on_conflict": "site_id,source,sample_timestamp"},
                               headers={"apikey": key, "Prefer": "resolution=ignore-duplicates,return=minimal"},
                               json=[{"site_id": "esyy-home", "source": SOURCE,
                                      "sample_timestamp": row["sample_timestamp"], "sample": row}
                                     for row in rows.values()], timeout=15, allow_redirects=False)
        result.raise_for_status()
    LOG.info("Sessioni Tesla importate o già presenti: %s", len(rows))
    return len(rows)


def main():
    log_path = credential_path().with_name("tesla-charge-history.log")
    handler = RotatingFileHandler(log_path, maxBytes=150_000, backupCount=2, encoding="utf-8")
    handler.setFormatter(logging.Formatter("%(asctime)s %(levelname)s %(message)s"))
    LOG.setLevel(logging.INFO)
    LOG.addHandler(handler)
    try:
        collect()
    except (OSError, RuntimeError, TypeError, ValueError, KeyError) as error:
        LOG.error("Importazione ricariche fallita: %s", type(error).__name__)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
