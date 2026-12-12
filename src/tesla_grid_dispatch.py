"""Send a bounded charging-current adjustment through the local Tesla signer."""
from datetime import datetime, timezone
import json
import logging
import subprocess
import time

import requests

from src.afore_windows_secret import credential_path, read_protected
from src.tesla_home import HOME_SCOPE, collector_lock, request_token, save_token, store_path

LOG = logging.getLogger("esyy_energy")
ENABLE_FILE = "tesla-grid-control.enabled"


def dispatch(amps, deadline, tesla_path, expected_request, solar=False):
    try:
        with collector_lock(), requests.Session() as session:
            config = json.loads(read_protected(store_path()))
            now = datetime.now(timezone.utc)
            if config["expires_at"] <= now.timestamp() + 60:
                token = request_token(session, config["client_id"], config["client_secret"],
                                      config.get("scope", HOME_SCOPE), grant_type="refresh_token",
                                      refresh_token=config["refresh_token"])
                save_token(config, token, now)
            key = read_protected(credential_path().with_name("tesla-fleet-signing-v2.dpapi"))
            current = json.loads(tesla_path.read_text(encoding="utf-8"))
            charge = current.get("grid_control") or {}
            if (not tesla_path.with_name(ENABLE_FILE).is_file()
                    or tesla_path.with_name("solar-mode.enabled").exists() != solar
                    or not (type(amps) is int and 5 <= amps <= 15 or solar and amps in ("start","stop"))
                    or deadline <= time.time()
                    or current.get("transport") != "fleet_telemetry"
                    or current.get("home_connected") is not True
                    or charge.get("stopped" if amps == "start" else "charging") is not True
                    or charge.get("requested_amps") != expected_request
                    or datetime.fromisoformat(current["valid_until"]).timestamp() <= time.time()):
                LOG.info("Tesla regolazione: misura o impostazione cambiata prima dell’invio")
                return
            if amps in ("start","stop"):
                if not 5 <= expected_request <= 15:
                    return False
            payload = json.dumps({
                "vin": config["vin"], "access_token": config["access_token"],
                "private_key": key.decode("ascii"), "reduce_amps": amps,
                "deadline": deadline,
            }).encode("ascii")
            completed = subprocess.run(
                ["wsl.exe", "-d", "Ubuntu", "-u", "root", "--exec", "python3",
                 "/mnt/c/workspace/esyy-TeslaConnector/tools/tesla-fleet-telemetry/configure_once_linux.py"],
                input=payload, capture_output=True, timeout=40, check=False,
                creationflags=subprocess.CREATE_NO_WINDOW,
            )
            accepted = completed.returncode == 0 and b"Reduction accepted: true" in completed.stdout
            LOG.info("Tesla regolazione: comando %s, esito %s", amps,
                     "accettato" if accepted else "non confermato")
            return accepted
    except (OSError, ValueError, TypeError, KeyError, RuntimeError, subprocess.SubprocessError) as error:
        LOG.warning("Tesla regolazione: comando interrotto (%s)", type(error).__name__)
