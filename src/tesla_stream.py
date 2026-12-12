"""Normalize vehicle-originated Fleet Telemetry to the existing home sample format."""

from __future__ import annotations

import argparse
from datetime import datetime, timedelta, timezone
import json
import logging
from logging.handlers import RotatingFileHandler
from math import isfinite
import time

from src.afore_windows_secret import credential_path, read_key, read_protected
from src.tesla_home import SOURCE, at_home, publish, store_path

LOG = logging.getLogger("tesla_stream")
FRESH_SECONDS = 120
SOC_FRESH_SECONDS = 330
FIELDS = {
    "Location", "ChargingCableType", "DetailedChargeState", "ChargePortLatch",
    "BatteryLevel", "ACChargingPower",
    "ChargeAmps", "ChargerVoltage", "ChargerPhases", "ChargeCurrentRequest",
}
PLUGGED = {"CableTypeIEC", "CableTypeSAE", "CableTypeGB_AC", "CableTypeGB_DC"}
IDLE = {"DetailedChargeStateStopped", "DetailedChargeStateComplete", "DetailedChargeStateNoPower"}


def number(value, lower, upper):
    if type(value) not in (int, float, str):
        return None
    try:
        value = float(value)
    except ValueError:
        return None
    return value if isfinite(value) and lower <= value <= upper else None


class VehicleState:
    def __init__(self, vin, home):
        self.vin = vin
        self.home = home
        self.fields = {}
        self.latest = None
        self.last_sample = None

    def process(self, payload, now):
        if not isinstance(payload, dict) or payload.get("vin") != self.vin:
            return None
        try:
            event_time = datetime.fromisoformat(payload["createdAt"])
            age = (now - event_time).total_seconds()
        except (KeyError, TypeError, ValueError):
            return None
        if age < -15 or age > FRESH_SECONDS or (self.latest and event_time < self.latest):
            return None
        records = payload.get("data")
        if not isinstance(records, list):
            return None

        changed = False
        for record in records:
            if not isinstance(record, dict):
                continue
            field = record.get("key")
            value = record.get("value")
            if field in FIELDS and isinstance(value, dict):
                self.fields[field] = (event_time, value if "invalid" not in value else {})
                changed = True
        if not changed:
            return None
        self.latest = event_time

        def current(field, max_age=FRESH_SECONDS):
            stamp, value = self.fields.get(field, (None, {}))
            return value if stamp and (now - stamp).total_seconds() <= max_age else {}

        cable = current("ChargingCableType").get("cableTypeValue")
        latch = current("ChargePortLatch").get("chargePortLatchValue")
        charging = current("DetailedChargeState").get("detailedChargeStateValue")
        location = current("Location").get("locationValue") or {}
        latitude = number(location.get("latitude"), -90, 90)
        longitude = number(location.get("longitude"), -180, 180)

        if charging == "DetailedChargeStateDisconnected" or latch == "ChargePortLatchDisengaged":
            state = "disconnected"
            self.fields.pop("ACChargingPower", None)
        elif cable in PLUGGED and latitude is not None and longitude is not None:
            state = "connected" if at_home(self.home, (latitude, longitude)) else "away"
        else:
            state = "unknown"

        stamp = event_time.isoformat()
        sample = {"schema_version": 1, "source": SOURCE, "sample_timestamp": stamp,
                  "observed_at": stamp, "home_connected": state == "connected",
                  "connection_state": state, "transport": "fleet_telemetry"}
        if state == "connected":
            power = current("ACChargingPower")
            soc = current("BatteryLevel", SOC_FRESH_SECONDS)
            kw = number(next(iter(power.values()), None), 0, 100)
            soc_pct = number(next(iter(soc.values()), None), 0, 100)
            if charging in IDLE:
                kw = 0
            expiry = min((self.fields[field][0] for field in ("Location", "ChargingCableType")))
            if "ACChargingPower" in self.fields and charging not in IDLE:
                expiry = min(expiry, self.fields["ACChargingPower"][0])
            sample["valid_until"] = (expiry + timedelta(seconds=FRESH_SECONDS)).isoformat()
            sample["measurements"] = {"tesla_charge_power_w": kw * 1000 if kw is not None else None,
                                      "tesla_soc_pct": soc_pct, "tesla_charge_power_method": "tesla"}
            controller_fields = {"amps": "ChargeAmps", "voltage": "ChargerVoltage", "phases": "ChargerPhases"}
            controller_values = {
                key: number(next(iter(current(field, 90).values()), None), 0, 300)
                for key, field in controller_fields.items()
            }
            if all(value is not None for value in controller_values.values()) and (
                charging == "DetailedChargeStateCharging" and kw is not None and kw > 0
            ):
                observed = min(self.fields[field][0] for field in (
                    *controller_fields.values(), "DetailedChargeState", "ACChargingPower",
                ))
                sample["grid_control"] = {
                    **controller_values, "observed_at": observed.isoformat(), "charging": True,
                }
                requested = number(next(iter(current("ChargeCurrentRequest", 90).values()), None), 1, 100)
                if requested is not None and requested.is_integer():
                    sample["grid_control"]["requested_amps"] = int(requested)
                    sample["grid_control"]["requested_at"] = self.fields["ChargeCurrentRequest"][0].isoformat()
            if charging == "DetailedChargeStateStopped":
                requested = number(next(iter(current("ChargeCurrentRequest", 90).values()), None), 5, 15)
                if requested is not None and int(requested) == requested:
                    sample["grid_control"] = {
                        "stopped": True, "charging": False,
                        "observed_at": self.fields["DetailedChargeState"][0].isoformat(),
                        "requested_amps": int(requested),
                        "requested_at": self.fields["ChargeCurrentRequest"][0].isoformat()
                    }
        if sample == self.last_sample:
            return None
        self.last_sample = sample
        # Distinct packets can share a vehicle timestamp. Keep their receive order in storage.
        return {**sample, "sample_timestamp": now.isoformat()}


def run(upload):
    import redis

    config = json.loads(read_protected(store_path()))
    state = VehicleState(config["vin"], tuple(config["home"]))
    key = read_key() if upload else None
    if upload and not key:
        raise RuntimeError("Credenziale ESYY Energy non disponibile")
    broker = redis.Redis(host="127.0.0.1", port=16379, socket_connect_timeout=5,
                         health_check_interval=15, decode_responses=True)
    channel = "esyy_telemetry_V_{" + config["vin"] + "}"
    while True:
        try:
            with broker.pubsub(ignore_subscribe_messages=True) as subscriber:
                subscriber.subscribe(channel)
                LOG.info("Ricevitore Fleet Telemetry in ascolto (invio: %s)", upload)
                for message in subscriber.listen():
                    try:
                        sample = state.process(json.loads(message["data"]), datetime.now(timezone.utc))
                        if sample is not None:
                            LOG.info("Evento Tesla: %s", sample["connection_state"])
                            if upload:
                                publish(sample, key)
                    except (ValueError, KeyError, RuntimeError, OSError) as exc:
                        LOG.warning("Evento non elaborato: %s", type(exc).__name__)
        except redis.RedisError:
            LOG.warning("Collegamento Redis non disponibile. Nuovo tentativo.")
            time.sleep(5)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--publish", action="store_true", help="Invia a ESYY Energy solo le misure filtrate")
    args = parser.parse_args()
    path = credential_path().with_name("tesla-stream.log")
    path.parent.mkdir(parents=True, exist_ok=True)
    handler = RotatingFileHandler(path, maxBytes=250_000, backupCount=2, encoding="utf-8")
    handler.setFormatter(logging.Formatter("%(asctime)s %(levelname)s %(message)s"))
    LOG.setLevel(logging.INFO)
    LOG.addHandler(handler)
    run(args.publish)


if __name__ == "__main__":
    main()
