"""Audit existing EMS snapshots only. No connection to inverter."""
from datetime import datetime
import base64
import json
from urllib.parse import urlsplit
from src.afore_ems_panel import API, SAMPLES, QUEUE, request, plan

def change(before, after, jobs):
    old,new=before["sample"]["holding"],after["sample"]["holding"]
    delta={k:[old.get(k),new.get(k)] for k in sorted(set(old)&set(new)) if old.get(k)!=new.get(k)}
    if not delta:
        return None
    local=False
    for job in jobs:
        if job["status"]!="verified" or datetime.fromisoformat(job["snapshot"])!=datetime.fromisoformat(before["sample_timestamp"]):
            continue
        try:
            settings=job.get("setting") or dict(kind="toggle",index=0,value=job["enabled"])
            address,values=plan({int(k):v for k,v in old.items()},settings)
            expected={**old,**{str(address+i):v for i,v in enumerate(values)}}
            local=expected==new
            if local:break
        except (ValueError,TypeError,KeyError):
            continue
    return dict(previous=before["sample_timestamp"],changes=delta,verified=local)

def push(s,credentials,unlock):
    from cryptography.hazmat.primitives import hashes,serialization
    from cryptography.hazmat.primitives.asymmetric import padding
    from pywebpush import webpush
    for uid in json.loads(credentials.with_name("pc-readers.json").read_text()):
        resp=s.get(API.split("/rest/")[0]+"/auth/v1/admin/users/"+uid,timeout=4)
        resp.raise_for_status()
        user=resp.json()
        config=user["user_metadata"].get("ems_alert")
        if not config or user["id"]!=uid or user["app_metadata"].get("provider")!="google":continue
        key=serialization.load_der_private_key(unlock(credentials.with_name("pc-seal.dpapi")),None)
        prefs=json.loads(key.decrypt(base64.b64decode(config),padding.OAEP(padding.MGF1(hashes.SHA256()),hashes.SHA256(),None)))
        sub=prefs["sub"]
        url=urlsplit(sub["endpoint"])
        if url.scheme!="https" or url.hostname not in ("web.push.apple.com","fcm.googleapis.com","updates.push.services.mozilla.com") or url.port or url.username:continue
        payload={"title":"ESYY Energy · Modifica inverter","body":"Variazione EMS senza comando ESYY verificato. Apri Diagnostica per i dettagli."}
        webpush(subscription_info=sub,data=json.dumps(payload),
                vapid_private_key=base64.urlsafe_b64encode(unlock(credentials.with_name("pc-vapid.dpapi"))).decode(),
                vapid_claims={"sub":"https://energy.esyy.it"},timeout=5,ttl=600)

def audit(s,state,save,credentials,unlock):
    cursor=state.get("ems_cursor")
    query={"source":"eq.afore_ems_panel","site_id":"eq.esyy-home","select":"sample_timestamp,sample","order":"sample_timestamp.asc","limit":750}
    if cursor:query["sample_timestamp"]="gte."+cursor
    rows=request(s,"GET",SAMPLES,query)
    if len(rows)<2:return 0
    pairs=[(a,b) for a,b in zip(rows,rows[1:]) if any(a["sample"]["holding"][k]!=b["sample"]["holding"][k] for k in a["sample"]["holding"].keys() & b["sample"]["holding"].keys())]
    jobs=request(s,"GET",QUEUE,{"select":"snapshot,setting,status,enabled","status":"eq.verified","snapshot":"gte."+rows[0]["sample_timestamp"],"limit":900}) if pairs else []
    events=[dict(site_id="esyy-home",source="ems_change",sample_timestamp=b["sample_timestamp"],sample=change(a,b,jobs)) for a,b in pairs]
    if events:
        res=s.post(API+SAMPLES,json=events,headers={"Prefer":"resolution=ignore-duplicates,return=minimal"},timeout=5)
        res.raise_for_status()
    last=rows[-1]["sample_timestamp"]
    if state.get("ems_live") and any(not e["sample"]["verified"] for e in events):
        push(s,credentials,unlock)
    state["ems_cursor"]=last
    state["ems_live"]=state.get("ems_live",False) or len(rows)<750
    state.pop("ems_error",None)
    save(state)
    return len(rows)

def sync(session,home,credentials,unlock):
    path=home/"ems-backfill.json"
    def save(state):
        tmp=path.with_suffix(".tmp")
        tmp.write_text(json.dumps(state))
        tmp.replace(path)
    state=json.loads(path.read_text()) if path.exists() else {}
    audit(session,state,save,credentials,unlock)
