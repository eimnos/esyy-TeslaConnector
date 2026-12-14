"""Rhoss IUT10, local Gree V1. Only discovery and status in the collector."""
import base64
import gzip
import json
import logging
import socket
import threading
import time
from datetime import datetime, timezone

from Crypto.Cipher import AES
from Crypto.Util.Padding import pad, unpad
from src.afore_windows_secret import credential_path, transform

MAC = "502cc655a10e"
DEST = ("192.168.1.64", 7000)
GENERIC = b"a3K8Bx%2r8Y7#xDh"
FIELDS = "Pow Mod TemUn HeWatOutTemSet CoWatOutTemSet WatBoxTemSet AllErr".split()


PROBES = "Pow Mod CoWatOutTemSet HeWatOutTemSet WatBoxTemSet TemUn AllErr TemRec ColHtWter HetHtWter TemRecB CoHomTemSet HeHomTemSet FastHtWter Quiet Emegcy LefHom SwDisFct SvSt VersatiSeries RomHomTemExt WatBoxExt FocModSwh HanFroSwh WatSyExhSwh BordTest ColColetSwh EndTemCotSwh ModelType AllInWatTemHi AllInWatTemLo AllOutWatTemHi AllOutWatTemLo HepOutWatTemHi HepOutWatTemLo WatBoxTemHi WatBoxTemLo RmoHomTemHi RmoHomTemLo WatBoxElcHeRunSta SyAnFroRunSta ElcHe1RunSta ElcHe2RunSta AnFrzzRunSta".split()
CORE = FIELDS + "WatBoxTemHi WatBoxTemLo WatBoxElcHeRunSta AllInWatTemHi AllInWatTemLo AllOutWatTemHi AllOutWatTemLo".split()
EXTRA = [x for x in PROBES if x not in CORE]
_cursor = 0


def packed(body, key, initial=0):
    cipher = AES.new(key, AES.MODE_ECB)
    block = cipher.encrypt(pad(json.dumps(body, separators=(",", ":")).encode(), 16))
    return dict(t="pack", cid="app", tcid=MAC, uid=0, i=initial,
                pack=base64.b64encode(block).decode())


def exchange(packet, key):
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as sock:
        sock.settimeout(1.6)
        sock.connect(DEST)
        start = time.monotonic()
        sock.send(json.dumps(packet, separators=(",", ":")).encode())
        outer = json.loads(sock.recv(16384))
        ms = round(1000*(time.monotonic()-start))
    if outer.get("cid") != MAC or outer.get("t") != "pack":
        raise ValueError("identity")
    block = AES.new(key, AES.MODE_ECB).decrypt(base64.b64decode(outer["pack"]))
    body = json.loads(unpad(block, 16))
    if body.get("mac", MAC) != MAC:
        raise ValueError("mac")
    return body, ms


def read(key, fields=FIELDS):
    if key is None:
        body, ms = exchange({"t":"scan"}, GENERIC)
        if body.get("t") != "dev" or str(body.get("mid")) != "9300":
            raise ValueError("model")
        return body, ms
    body, ms = exchange(packed(dict(t="status", mac=MAC, cols=fields), key), key)
    if body.get("r") != 200 or body.get("t") != "dat" or not body.get("cols") or len(body["cols"]) != len(body["dat"]):
        raise ValueError("status")
    return body, ms

def collect(folder):
    global _cursor
    row = {"utc":datetime.now(timezone.utc).isoformat(), "errors":[]}
    keyfile = credential_path().with_name("rhoss.dpapi")
    row["status_requested"] = keyfile.exists()
    started = time.monotonic()
    row["offset_ms"] = []
    for attempt, offset in enumerate((0.6, 3.8, 7.0)):
        time.sleep(max(0, started + offset - time.monotonic()))
        row["offset_ms"].append(round(1000*(time.monotonic()-started)))
        try:
            key = transform(keyfile.read_bytes(), True) if row["status_requested"] else None
            body, ms = read(key, CORE)
            row.update(raw=body, latency_ms=ms, utc=datetime.now(timezone.utc).isoformat())
            if key and attempt < 2 and ms < 900:
                group = EXTRA[_cursor:_cursor+10]
                _cursor = (_cursor+10) if _cursor+10 < len(EXTRA) else 0
                try:
                    row["extra"], row["extra_ms"] = read(key, ["Pow"]+group)
                except Exception as exc:
                    row["extra_error"] = type(exc).__name__
            break
        except Exception as exc:
            row["errors"].append(type(exc).__name__)
    row["attempts"] = attempt+1
    folder.mkdir(exist_ok=True, parents=True)
    with gzip.open(folder / (row["utc"][:10]+".jsonl.gz"), "at", encoding="utf8") as f:
        f.write(json.dumps(row,separators=(",",":"))+"\n")
    return row


def metrics(row, stamp):
    age = (datetime.fromisoformat(stamp)-datetime.fromisoformat(row["utc"])).total_seconds()
    if not 0 <= age < 22:
        return {}
    body = row.get("raw", {})
    out = {"rhoss_ok":int(bool(body)), "rhoss_age_s":round(age,1),
           "rhoss_attempts":row["attempts"], "rhoss_status":int(body.get("t") == "dat")}
    if body:
        out["rhoss_ms"] = row["latency_ms"]
    if body.get("t") == "dat":
        values = dict(zip(body["cols"], body["dat"]))
        extra = row.get("extra", {})
        values.update({k:v for k,v in zip(extra.get("cols",[]),extra.get("dat",[])) if k not in values})
        for sensor, name in (("WatBox","tank"),("AllInWat","return"),("AllOutWat","flow"),("HepOutWat","hp_out")):
            hi, lo = values.get(sensor+"TemHi"), values.get(sensor+"TemLo")
            if type(hi) is int and 60 <= hi <= 200 and type(lo) is int and 0 <= lo <= 9:
                out["rhoss_"+name+"_c"] = round(hi-100+lo/10,1)
        for k in FIELDS + ["WatBoxElcHeRunSta","ElcHe1RunSta","ElcHe2RunSta","SwDisFct"]:
            if type(values.get(k)) in (int,float):
                out["rhoss_"+k] = values[k]
    return out


_worker = None
_recent = None


def _poll(folder):
    global _recent
    try:
        _recent = collect(folder)
    except Exception:
        logging.exception("Rhoss: raccolta non disponibile")


def begin_sample(output):
    global _worker, _recent
    if _worker and _worker.is_alive():
        return
    row, _recent = _recent, None
    _worker = threading.Thread(target=_poll, args=(output.with_name("rhoss_diagnostics"),), daemon=True)
    _worker.start()
    return row


def finish_sample(row, payload):
    if row:
        m = payload["measurements"]
        m.update(metrics(row, payload["sample_timestamp"]))
        watch(m, datetime.fromisoformat(payload["sample_timestamp"]).timestamp())


_since = _last = _confirmed = None


def watch(m, now):
    """Require low power throughout and no more than one missed status."""
    global _since, _last, _confirmed
    watts = m.get("heat_pump_power_w")
    if _last is None or not 0 < now - _last <= 16:
        _since = _confirmed = None
    _last = now
    flag = m.get("rhoss_WatBoxElcHeRunSta")
    if flag not in (None, 1) or watts is None or not 0 <= watts < 1800:
        _since = _confirmed = None
        return
    if flag is None:
        return
    stamp = now - m.get("rhoss_age_s", 0)
    if _confirmed is None or not 0 < stamp - _confirmed <= 22:
        _since = stamp
    _confirmed = stamp
    if stamp - _since >= 120:
        m["rhoss_mismatch"] = 1
