"""Publish the existing local supervisor log, never poll hardware."""
import sys, os, json, math, base64, time
from pathlib import Path
from datetime import datetime, timezone, timedelta
from urllib.parse import urlsplit
ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT/'.venv'/'pcpush'))
import requests
from src.afore_windows_secret import read_key, credential_path, read_protected
from src.afore_ems_panel import API, SAMPLES

HOME = Path(os.environ["LOCALAPPDATA"])/"EsyyMonitor"
STATE = HOME/"energy-sync.json"
SITE = "esyy-home"


def clean(r):
    stamp = datetime.fromisoformat(r['utc']).astimezone(timezone.utc)
    result = {"utc":stamp.isoformat()}
    for group, fields in (("local","pc energy flow"),("resources","uptime_s ram_pct disk_free_mb cpu_pct"),("thermal","cpu_c gfx_c soc_c")):
        values = r.get(group) or {}
        result[group] = {k:v for k in fields.split() if
                         (type(v:=values.get(k)) is bool if group=="local" else
                          type(v:=values.get(k)) in (int,float) and math.isfinite(v))}
    return result


def pack(source, stamp, body):
    return dict(site_id=SITE,source=source,sample_timestamp=stamp,sample=body)


def read_rows():
    records = {}
    cutoff = (datetime.now(timezone.utc)-timedelta(days=32)).isoformat()
    for name in ("previous.jsonl","monitor.jsonl"):
        path = HOME/name
        if not path.exists():
            continue
        with path.open(encoding="utf-8-sig") as file:
            for line in file:
                try:
                    row = clean(json.loads(line))
                    if row["utc"] >= cutoff:
                        records[row["utc"]] = row
                except (KeyError,ValueError,TypeError,AttributeError):
                    continue
    return [records[k] for k in sorted(records)]


def save(state):
    tmp = STATE.with_suffix(".tmp")
    tmp.write_text(json.dumps(state),encoding="utf8")
    tmp.replace(STATE)


def upload(s, rows, state):
    if not rows:
        raise ValueError("no records")
    last = state.get("cursor","")
    hour = state.get("hour","")
    blocks = {}
    current = rows[-1]["utc"][:13]
    for row in rows:
        h = row["utc"][:13]
        if hour < h < current:
            blocks.setdefault(h,[]).append(row)
    pending = [pack("esyy_pc_hour",h+":00:00+00:00",{"rows":v}) for h,v in blocks.items()]
    pending.extend(pack("esyy_pc",r["utc"],r) for r in rows if r["utc"]>last and r["utc"][:13]==current)
    for i in range(0,len(pending),24):
        response = s.post(API+SAMPLES,json=pending[i:i+24],timeout=5,
                          headers={"Prefer":"resolution=ignore-duplicates,return=minimal"})
        response.raise_for_status()
        for item in pending[i:i+24]:
            if item["source"]=="esyy_pc_hour":
                state["hour"]=item["sample_timestamp"][:13]
            else:
                state["cursor"]=item["sample_timestamp"]
        save(state)
    return len(pending)


def notify(s,row,state):
    recipients=credential_path().with_name("pc-readers.json")
    if not recipients.exists() or time.time()-datetime.fromisoformat(row["utc"]).timestamp()>180:
        return
    from cryptography.hazmat.primitives import hashes,serialization
    from cryptography.hazmat.primitives.asymmetric import padding
    from pywebpush import webpush
    for uid in json.loads(recipients.read_text()):
        resp=s.get(API.split("/rest/")[0]+"/auth/v1/admin/users/"+uid,timeout=4)
        resp.raise_for_status()
        user=resp.json()
        if user["app_metadata"].get("provider")!="google" or user["id"]!=uid:
            continue
        config=user["user_metadata"].get("pc_alert")
        if not config:
            continue
        key=serialization.load_der_private_key(read_protected(credential_path().with_name("pc-seal.dpapi")),None)
        prefs=json.loads(key.decrypt(base64.b64decode(config),padding.OAEP(padding.MGF1(hashes.SHA256()),hashes.SHA256(),None)))
        sub=prefs["sub"]
        url=urlsplit(sub["endpoint"])
        if url.scheme!="https" or url.hostname not in ("web.push.apple.com","fcm.googleapis.com","updates.push.services.mozilla.com") or url.port or url.username:
            continue
        limit=prefs["limit"]
        if type(limit)!=int or not 50<=limit<=100:
            continue
        values=row["thermal"]
        if not values:
            continue
        hottest=max(values,key=values.get)
        peak=values[hottest]
        if peak<limit-3 and len(values)==3:
            state.pop(uid,None)
        elif peak>=limit and uid not in state:
            payload={"title":"ESYY-PC · Temperatura alta","body":f"{hottest[:-2].upper()} {peak} °C · soglia {limit} °C"}
            webpush(subscription_info=sub,data=json.dumps(payload),
                    vapid_private_key=base64.urlsafe_b64encode(read_protected(credential_path().with_name("pc-vapid.dpapi"))).decode(),
                    vapid_claims={"sub":"https://energy.esyy.it"},timeout=5,ttl=180)
            state[uid]=row["utc"]
        save(state)


if __name__=="__main__":
    try:
        state=json.loads(STATE.read_text()) if STATE.exists() else {}
        rows=read_rows()
        with requests.Session() as session:
            session.headers["apikey"]=read_key()
            print("Uploaded",upload(session,rows,state),len(rows),rows[-1]["utc"],flush=True)
            notify(session,rows[-1],state)
            try:
                from src.ems_watch import sync
                sync(session,HOME,credential_path(),read_protected)
                state.pop("ems_error",None)
            except Exception as exc:
                state["ems_error"]=type(exc).__name__
        state.pop("error",None)
        save(state)
    except Exception as exc:
        print(type(exc).__name__,getattr(getattr(exc,"response",None),"status_code",None))
        if "state" in globals():
            state["error"]=type(exc).__name__
            save(state)
        sys.exit(1)
