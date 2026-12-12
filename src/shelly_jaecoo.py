"""Read the Jaecoo outlet from a local Shelly EM Gen1."""
import ipaddress
import json
import math
from pathlib import Path
from urllib.request import ProxyHandler, build_opener


def read_jaecoo(config_path: Path) -> dict:
    """Return no measurements when the configured meter cannot be verified."""
    try:
        config = json.loads(config_path.read_text(encoding="utf-8-sig"))
        address = ipaddress.IPv4Address(config["ip"])
        if not address.is_private or address.is_loopback:
            return {}
        client = build_opener(ProxyHandler({}))
        with client.open(f"http://{address}/shelly", timeout=1) as response:
            device = json.loads(response.read(4096))
        if device["type"] != "SHEM" or device["mac"].upper() != config["mac"].upper():
            return {}
        with client.open(f"http://{address}/emeter/0", timeout=1) as response:
            meter = json.loads(response.read(4096))
        power, energy = meter["power"], meter["total"]
        if meter["is_valid"] is not True or not all(
            type(value) in (float, int) and math.isfinite(value) and value >= 0
            for value in (power, energy)
        ):
            return {}
        result = {"jaecoo_power_w": power, "jaecoo_total_wh": energy}
        voltage = meter.get("voltage")
        if type(voltage) in (float,int) and 0 <= voltage <= 400:
            result["shelly_v"] = voltage
        return result
    except (OSError, ValueError, TypeError, KeyError, AttributeError):
        return {}
