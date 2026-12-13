"""Read the two channels of a local Shelly Pro EM 50."""
import gzip
import logging
from datetime import datetime, timezone
import ipaddress
import json
import math
from pathlib import Path
from http.client import HTTPException, HTTPConnection


def metrics(status):
    result = {}
    for channel, name in enumerate(("heat_pump", "air_conditioner")):
        meter = status[f"em1:{channel}"]
        energy = status.get(f"em1data:{channel}") or {}
        watts = meter.get("act_power")
        if (meter.get("id") != channel or meter.get("errors") or
                type(watts) not in (int,float) or not math.isfinite(watts) or watts < 0):
            return {}
        result[name+"_power_w"] = watts
        for block, field, suffix in (
            (meter, "current", "a"), (meter, "voltage", "v"),
            (meter, "aprt_power", "va"), (meter, "pf", "pf"),
            (meter, "freq", "hz"), (energy, "total_act_ret_energy", "returned_wh")
        ):
            value = block.get(field)
            if type(value) in (float,int) and math.isfinite(value):
                result[name+"_"+suffix] = value
        wh = energy.get("total_act_energy")
        if energy.get("id") == channel and type(wh) in (float,int) and math.isfinite(wh) and wh >= 0:
            result[name+"_total_wh"] = wh
    result["climate_power_w"] = round(result["heat_pump_power_w"] + result["air_conditioner_power_w"], 3)
    if "heat_pump_total_wh" in result and "air_conditioner_total_wh" in result:
        result["climate_total_wh"] = round(result["heat_pump_total_wh"] + result["air_conditioner_total_wh"], 3)
    return result


def read_climate(path: Path):
    try:
        config = json.loads(path.read_text(encoding="utf-8-sig"))
        ip = ipaddress.IPv4Address(config["ip"])
        if not ip.is_private or ip.is_loopback:
            return {}

        def get(endpoint):
            conn = HTTPConnection(str(ip), timeout=1)
            try:
                conn.request("GET",endpoint)
                response = conn.getresponse()
                if response.status != 200:
                    raise ValueError("Invalid response")
                return json.loads(response.read(32768))
            finally:
                conn.close()

        device = get("/shelly")
        if device["app"] != "ProEM" or device["mac"].upper() != config["mac"].upper():
            return {}
        status = get("/rpc/Shelly.GetStatus")
        now = datetime.now(timezone.utc)
        try:
            folder = path.parent / "climate_diagnostics"
            folder.mkdir(exist_ok=True)
            with gzip.open(folder / (now.date().isoformat()+".jsonl.gz"), "at", encoding="utf-8") as log:
                log.write(json.dumps({"utc":now.isoformat(),"device":device,"status":status},separators=(",",":"))+"\n")
        except OSError:
            logging.exception("Archivio diagnostico Clima non disponibile")
        result = metrics(status)
        for key, value in (("climate_temperature_c",status.get("switch:0",{}).get("temperature",{}).get("tC")),
                           ("climate_rssi",status.get("wifi",{}).get("rssi")),
                           ("climate_uptime",status.get("sys",{}).get("uptime"))):
            if type(value) in (int,float) and math.isfinite(value):
                result[key]=value
        return result
    except (OSError, HTTPException, ValueError, TypeError, KeyError, AttributeError):
        return {}
