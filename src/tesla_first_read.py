"""Read Tesla charge data once, with a local OAuth callback and no token storage."""

from __future__ import annotations

import argparse
import getpass
import secrets
import time
import webbrowser
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, HTTPServer
from urllib.parse import parse_qs, quote, urlencode, urlsplit

import requests

from src.tesla_readonly_status import build_status_snapshot


AUTHORIZE_URL = "https://auth.tesla.com/oauth2/v3/authorize"
TOKEN_URL = "https://fleet-auth.prd.vn.cloud.tesla.com/oauth2/v3/token"
FLEET_URL = "https://fleet-api.prd.eu.vn.cloud.tesla.com"
CALLBACK = "http://localhost:3000/callback"
SCOPE = "openid vehicle_device_data"


def authorize(client_id: str, scope: str = SCOPE) -> str:
    state = secrets.token_urlsafe(32)
    code = None
    denied = False

    class CallbackHandler(BaseHTTPRequestHandler):
        def log_message(self, _format, *args):
            pass  # The request URL contains the authorization code.

        def do_GET(self):
            nonlocal code, denied
            url = urlsplit(self.path)
            if url.path != "/callback":
                self.send_error(404)
                return
            query = parse_qs(url.query)
            response_state = query.get("state", [""])[0]
            if not secrets.compare_digest(response_state.encode(), state.encode()):
                self.send_error(400, "Invalid OAuth state")
                return
            code = query.get("code", [None])[0]
            denied = not code or "error" in query
            self.send_response(400 if denied else 200)
            self.send_header("Content-Type", "text/plain; charset=utf-8")
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            message = "Autorizzazione non ricevuta." if denied else "Autorizzazione ricevuta. Torna a PowerShell."
            self.wfile.write(message.encode())

    params = urlencode({
        "client_id": client_id, "redirect_uri": CALLBACK, "response_type": "code",
        "scope": scope, "state": state, "require_requested_scopes": "true",
        "show_keypair_step": "false",
    })
    with HTTPServer(("127.0.0.1", 3000), CallbackHandler) as server:
        server.timeout = 1
        login_url = f"{AUTHORIZE_URL}?{params}"
        print("Accedi a Tesla nel browser e autorizza l'accesso alle informazioni del veicolo.", flush=True)
        if not webbrowser.open(login_url):
            print(f"Apri nel browser su questo PC: {login_url}", flush=True)
        deadline = time.monotonic() + 300
        while code is None and not denied and time.monotonic() < deadline:
            server.handle_request()
    if denied or code is None:
        raise RuntimeError("Autorizzazione Tesla rifiutata o scaduta.")
    return code


def get_json(response: requests.Response, operation: str):
    if response.status_code != 200:
        raise RuntimeError(f"{operation}: Tesla ha risposto HTTP {response.status_code}.")
    return response.json()


def request_token(session: requests.Session, client_id: str, secret: str, scope: str, **grant) -> dict:
    response = session.post(TOKEN_URL, data={
        "client_id": client_id, "client_secret": secret, "scope": scope, **grant,
    }, timeout=20, allow_redirects=False)
    token = get_json(response, "Scambio OAuth")
    if not token.get("access_token"):
        raise RuntimeError("Tesla non ha restituito un token di accesso.")
    if token.get("scope") and set(token["scope"].split()) - set(scope.split()):
        raise RuntimeError("Tesla ha restituito permessi aggiuntivi. Lettura interrotta.")
    return token


def exchange_code(session: requests.Session, client_id: str, secret: str, code: str, scope: str = SCOPE) -> dict:
    return request_token(session, client_id, secret, scope, grant_type="authorization_code",
                         code=code, audience=FLEET_URL, redirect_uri=CALLBACK)


def select_vehicle(session: requests.Session) -> dict:
    vehicles = get_json(session.get(f"{FLEET_URL}/api/1/vehicles", timeout=20, allow_redirects=False),
                        "Elenco veicoli")["response"]
    if not vehicles:
        raise RuntimeError("Tesla non ha restituito veicoli per questo account.")
    if len(vehicles) == 1:
        vehicle = vehicles[0]
    else:
        for index, option in enumerate(vehicles, 1):
            print(f"{index}. VIN finale {str(option.get('vin', ''))[-4:]}")
        selected = input("Numero del veicolo da leggere: ").strip()
        if not selected.isdecimal() or not 1 <= int(selected) <= len(vehicles):
            raise RuntimeError("Numero del veicolo non valido.")
        vehicle = vehicles[int(selected) - 1]

    return vehicle


def read_charge(session: requests.Session, client_id: str, secret: str, code: str) -> None:
    token = exchange_code(session, client_id, secret, code)
    session.headers.update({"Authorization": f"Bearer {token['access_token']}"})
    vehicle = select_vehicle(session)
    state = vehicle.get("state")
    print(f"Stato veicolo: {state or 'sconosciuto'}")
    if state != "online":
        print("Veicolo non online. Riprova quando è già attivo.")
        return
    vin = vehicle.get("vin")
    if not isinstance(vin, str) or not vin:
        raise RuntimeError("Tesla non ha restituito il VIN del veicolo selezionato.")
    response = session.get(f"{FLEET_URL}/api/1/vehicles/{quote(vin, safe='')}/vehicle_data",
                           params={"endpoints": "charge_state"}, timeout=20, allow_redirects=False)
    data = get_json(response, "Lettura dati di ricarica")["response"]
    snapshot = build_status_snapshot({"vehicle": vehicle, "vehicle_data": data})
    timestamp = (data.get("charge_state") or {}).get("timestamp")
    if isinstance(timestamp, (int, float)) and 0 < timestamp < 10**13:
        print(f"Ora misura (UTC): {datetime.fromtimestamp(timestamp / 1000, tz=timezone.utc).isoformat()}")
    for label, key, unit in (("Batteria Tesla", "battery_level", "%"),
                             ("Potenza di ricarica", "charger_power_kw", " kW"),
                             ("Stato ricarica", "charging_state", "")):
        value = snapshot[key]
        print(f"{label}: {f'{value}{unit}' if value is not None else 'non disponibile'}")


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--client-id", required=True)
    args = parser.parse_args()
    secret = getpass.getpass("Segreto del cliente Tesla (input nascosto): ").strip()
    if not secret:
        print("Segreto cliente mancante.")
        return 2
    try:
        code = authorize(args.client_id)
        with requests.Session() as session:
            read_charge(session, args.client_id, secret, code)
    except requests.RequestException:
        print("Connessione a Tesla non riuscita.")
        return 1
    except OSError:
        print("Callback locale non disponibile. Controlla se la porta 3000 è occupata.")
        return 1
    except RuntimeError as error:
        print(error)
        return 1
    except (ValueError, KeyError, TypeError, AttributeError):
        print("Tesla ha restituito una risposta inattesa.")
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
