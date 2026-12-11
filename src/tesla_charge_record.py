"""Persist charging sessions from the existing Fleet Telemetry Redis stream."""

from datetime import datetime, timedelta, timezone
from hashlib import sha256
import json
import logging
from logging.handlers import RotatingFileHandler
import time
from zoneinfo import ZoneInfo

import requests

from src.afore_windows_secret import credential_path, read_key, read_protected
from src.tesla_home import SUPABASE_ORIGIN, at_home, store_path
from src.tesla_stream import number

SOURCE = "tesla_charge_telemetry"
LOG = logging.getLogger(SOURCE)
CHARGING = "DetailedChargeStateCharging"
COMPLETE = "DetailedChargeStateComplete"
DISCONNECTED = "DetailedChargeStateDisconnected"
ROME = ZoneInfo("Europe/Rome")


class Recorder:
    def __init__(self, path, vin, home):
        self.path = path
        self.vin = vin
        self.home = home
        self.state = json.loads(path.read_text(encoding="utf-8")) if path.exists() else {
            "active": None, "pending": [],
        }
        self.location = None
        self.latest = None
        self.charge_state = None

    def save(self):
        temp = self.path.with_suffix(".tmp")
        temp.write_text(json.dumps(self.state), encoding="utf-8")
        temp.replace(self.path)

    def finish(self, stamp):
        active = self.state["active"]
        if not active:
            return
        self.state["active"] = None
        ac = active.get("ac", 0)
        dc = active.get("dc", 0)
        kwh = dc if active.get("fast") or not ac else ac
        if kwh > 0:
            started = active["start"]
            identifier = sha256(f"{self.vin}:{started}".encode()).hexdigest()[:32]
            row = {
                "source": SOURCE, "schema_version": 1, "id": "stream-" + identifier,
                "sample_timestamp": started, "ended_at": stamp.isoformat(),
                "date": datetime.fromisoformat(started).astimezone(ROME).date().isoformat(),
                "place": "Casa" if active.get("home") else "Luogo da classificare",
                "kwh": round(kwh, 3), "cost": None,
                "energy_basis": "battery" if active.get("fast") or not ac else "charger",
                "home": active.get("home"), "partial_start": active["partial_start"],
            }
            self.state["pending"].append(row)
            LOG.info("Sessione terminata e salvata in coda")
        self.save()

    def process(self, payload, now):
        if payload.get("vin") != self.vin:
            return
        stamp = datetime.fromisoformat(payload["createdAt"])
        if stamp.tzinfo is None or stamp > now + timedelta(seconds=15) or (
            self.latest and stamp < self.latest
        ):
            return
        self.latest = stamp
        fields = {item["key"]: item["value"] for item in payload["data"]
                  if isinstance(item.get("value"), dict) and "invalid" not in item["value"]}
        location = fields.get("Location", {}).get("locationValue", {})
        lat = number(location.get("latitude"), -90, 90)
        lon = number(location.get("longitude"), -180, 180)
        if lat is not None and lon is not None:
            self.location = (stamp, at_home(self.home, (lat, lon)))
        status = fields.get("DetailedChargeState", {}).get("detailedChargeStateValue")
        previous = self.charge_state
        if status:
            self.charge_state = status
        counters = {}
        for name, field in (("ac", "ACChargingEnergyIn"), ("dc", "DCChargingEnergyIn")):
            value = number(next(iter(fields.get(field, {}).values()), None), 0, 250)
            if value is not None:
                counters[name] = value
        active = self.state["active"]
        if active and self.charge_state == CHARGING and counters and all(
            active.get(name, 0) > value + 0.25 for name, value in counters.items()
        ):
            self.finish(stamp)
            active = None
        if not active and status == CHARGING:
            active = self.state["active"] = {
                "start": stamp.isoformat(), "partial_start": previous is None,
            }
            LOG.info("Ricarica rilevata")
        if not active:
            return
        before = active.copy()
        if self.location and abs((stamp - self.location[0]).total_seconds()) <= 120:
            active.setdefault("home", self.location[1])
        fast = number(next(iter(fields.get("DCChargingPower", {}).values()), None), 0, 500)
        if fast:
            active["fast"] = True
        for name, value in counters.items():
            active[name] = max(active.get(name, 0), value)
        if counters:
            LOG.debug("Contatori ricarica ricevuti: %s", ",".join(sorted(counters)))
        latch = fields.get("ChargePortLatch", {}).get("chargePortLatchValue")
        if status == DISCONNECTED or latch == "ChargePortLatchDisengaged":
            self.finish(stamp)
        elif active != before or (status == CHARGING and previous != CHARGING):
            self.save()

    def upload(self, key):
        for row in list(self.state["pending"]):
            response = requests.post(
                SUPABASE_ORIGIN + "/rest/v1/afore_telemetry_samples",
                params={"on_conflict": "site_id,source,sample_timestamp"},
                headers={"apikey": key, "Prefer": "resolution=ignore-duplicates,return=minimal"},
                json={"site_id": "esyy-home", "source": SOURCE,
                      "sample_timestamp": row["sample_timestamp"], "sample": row},
                timeout=10, allow_redirects=False,
            )
            response.raise_for_status()
            self.state["pending"].remove(row)
            self.save()
            LOG.info("Sessione inviata al Bilancio")


def main():
    import redis

    path = credential_path().with_name("tesla-charge-record.json")
    handler = RotatingFileHandler(path.with_suffix(".log"), maxBytes=150_000, backupCount=2, encoding="utf-8")
    handler.setFormatter(logging.Formatter("%(asctime)s %(levelname)s %(message)s"))
    LOG.addHandler(handler)
    LOG.setLevel(logging.INFO)
    config = json.loads(read_protected(store_path()))
    recorder = Recorder(path, config["vin"], tuple(config["home"]))
    key = read_key()
    if not key:
        raise RuntimeError("Credenziale ESYY Energy non disponibile")
    broker = redis.Redis(host="127.0.0.1", port=16379, socket_connect_timeout=5,
                         health_check_interval=15, decode_responses=True)
    next_upload = 0
    while True:
        try:
            with broker.pubsub(ignore_subscribe_messages=True) as subscriber:
                subscriber.subscribe("esyy_telemetry_V_{" + config["vin"] + "}")
                LOG.info("Ricevitore sessioni in ascolto")
                while True:
                    message = subscriber.get_message(timeout=2)
                    if message:
                        try:
                            recorder.process(json.loads(message["data"]), datetime.now(timezone.utc))
                        except (TypeError, ValueError, KeyError) as error:
                            LOG.warning("Pacchetto ignorato: %s", type(error).__name__)
                    if recorder.state["pending"] and time.monotonic() >= next_upload:
                        next_upload = time.monotonic() + 30
                        try:
                            recorder.upload(key)
                        except requests.RequestException as error:
                            LOG.warning("Invio in attesa: %s", type(error).__name__)
        except redis.RedisError:
            LOG.warning("Collegamento Redis non disponibile. Nuovo tentativo.")
            time.sleep(5)


if __name__ == "__main__":
    main()
