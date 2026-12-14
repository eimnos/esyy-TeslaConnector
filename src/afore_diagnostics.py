"""Afore v1.4 FC04 only. Local diagnostic history, independent of control."""
import gzip
import json
import logging
from datetime import datetime, timezone
from pathlib import Path
from time import monotonic

FAULT_NAMES = ("PvErr1 PvErr2 BatErr1 BatErr2 GridErr OffGridErr DCErr1 DCErr2 "
               "ACErr SysErr1 SysErr2 PermErr InWarning OutWarning").split()


def signed(v):
    return v - 65536 if v >= 32768 else v


def capture(client, grid, folder):
    start = monotonic()
    now = datetime.now(timezone.utc)
    row = dict(grid, utc=now.isoformat(), missing=[], raw={})
    for addr, count in ((2500, 5), (3000, 28), (1503, 8), (2000, 17)):
        try:
            if monotonic() - start > 2:
                raise TimeoutError
            v = list(client.read_input_registers(addr, count))
            if len(v) != count or any(not 0 <= x <= 65535 for x in v):
                raise ValueError
            row["raw"][addr] = v
            if addr == 2500:
                row.update(run_state=v[0], limit_mask=v[1]*65536+v[2],
                           grid_control_mask=v[3]*65536+v[4])
            elif addr == 3000:
                row["flags"] = {name: hi*65536+lo for name, hi, lo in
                                zip(FAULT_NAMES, v[::2], v[1::2])}
            elif addr == 1503:
                row.update(eps_v=v[0]/10, eps_a=signed(v[3])/100,
                           eps_hz=v[6]/100, eps_w=signed(v[7]))
            else:
                row.update(battery_state=v[0], battery_c=signed(v[1])/10,
                           soc=v[2], soh=v[3], battery_v=v[4]/10,
                           battery_a=signed(v[5])/100, battery_w=signed(v[7])*65536+v[8],
                           storage_connection_raw=v[16])
        except Exception:
            row["missing"].append(addr)
    row["duration_ms"] = round((monotonic()-start)*1000)
    folder = Path(folder)
    folder.mkdir(exist_ok=True, parents=True)
    with gzip.open(folder / f"{now.date()}.jsonl.gz", "at", encoding="utf8") as f:
        f.write(json.dumps(row, separators=(",", ":"))+"\n")
    return row


def archive(client, grid):
    try:
        return capture(client, grid, Path(__file__).resolve().parents[1]/"data"/"afore_diagnostics")
    except Exception:
        logging.warning("Archivio diagnostico Afore non disponibile")
