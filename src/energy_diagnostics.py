"""Passive measurements, descriptive thresholds only. No control actions."""
from datetime import datetime
import json
import logging


def grid_quality(reader):
    try:
        registers = reader._client.read_input_registers(507, 7)
        volts, hz = registers[0]/10, registers[6]/100
        grid = {"afore_v": volts if 0 <= volts <= 400 else None,
                "grid_hz": hz if 0 <= hz <= 100 else None}
    except Exception:
        logging.warning("Lettura tensione Afore non disponibile")
        grid = {}

    return grid


def detect(previous, current):
    m = current["measurements"]
    p = previous.get("measurements", {})
    stamp = current["sample_timestamp"]
    old = previous.get("sample_timestamp")
    dt = (datetime.fromisoformat(stamp)-datetime.fromisoformat(old)).total_seconds() if old else None
    if dt is not None and dt <= 0:
        return None
    events = []
    if dt and dt > 25:
        events.append("gap")
    if dt and dt <= 25:
        for key, threshold in (("afore_v",4),("shelly_v",4),("grid_hz",.2),
                               ("load_power_w",1500),("pv_power_w",2000),("battery_power_w",2000)):
            if m.get(key) is not None and p.get(key) is not None and abs(m[key]-p[key]) >= threshold-1e-8:
                events.append(key)
    active = set(previous.get("alerts", []))
    flags = {
        "rhossMismatch": m.get("rhoss_mismatch") == 1,
        "rhossError": m.get("rhoss_AllErr",0) != 0,
        "voltage": any(m.get(k) is not None and not 207 <= m[k] <= 253 for k in ("afore_v","shelly_v")),
        "frequency": m.get("grid_hz") is not None and not 49.5 <= m["grid_hz"] <= 50.5,
        "import": (m.get("grid_import_w") or 0)>6000,
        "climateMeter": m.get("climate_power_w") is None,
        "meter": m.get("shelly_v") is None,
        "inverter": m.get("afore_v") is None or m.get("grid_hz") is None,
        "battery": m.get("battery_soc_pct") is None,
    }
    if "import" in active and m.get("grid_import_w") is None:
        flags["import"] = True
    for code, field in (("rhossMismatch","rhoss_WatBoxElcHeRunSta"),("rhossError","rhoss_AllErr")):
        if code in active and (m.get(field) is None or
                (code=="rhossMismatch" and m[field]==1 and (m.get("heat_pump_power_w") or 0)<1800)):
            flags[code] = True
    for k, dependencies in {"voltage":["afore_v","shelly_v"],"frequency":["grid_hz"]}.items():
        if k in active and any(m.get(x) is None for x in dependencies):
            flags[k] = True
    current["alerts"] = sorted(k for k,v in flags.items() if v)
    events.extend(k if v else k+"_end" for k,v in flags.items() if v != (k in active))
    if events:
        return {"source":"energy_diagnostics", "sample_timestamp":stamp, "events":events,
                "seconds":round(dt,1) if dt else None, "before":p, "after":m}


def record(output, payload, queue, enqueue):
    try:
        previous = json.loads(output.read_text(encoding="utf-8-sig")) if output.exists() else {}
        event = detect(previous, payload)
        if event:
            with output.with_name("energy_events.jsonl").open("a",encoding="utf-8") as log:
                log.write(json.dumps(event, separators=(",",":"))+"\n")
            enqueue(queue,event)
    except Exception:
        logging.exception("Registrazione diagnostica non riuscita")
