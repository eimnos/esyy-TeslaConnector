"""Check the public TLS endpoint before pairing a vehicle for Fleet Telemetry."""

import argparse
import socket
import ssl
import sys


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("hostname")
    parser.add_argument("--port", type=int, default=443)
    parser.add_argument("--ca-file", help="CA bundle that the vehicle will be configured to trust")
    args = parser.parse_args()
    try:
        # Use the same hostname for DNS, SNI and certificate verification.
        context = ssl.create_default_context(cafile=args.ca_file)
        with socket.create_connection((args.hostname, args.port), timeout=5) as connection:
            with context.wrap_socket(connection, server_hostname=args.hostname) as tls:
                print(f"TLS: {tls.version()}; certificate expires {tls.getpeercert().get('notAfter')}")
    except ssl.SSLError as error:
        print(f"TLS check not completed: {error}", file=sys.stderr)
        return 2
    except OSError as error:
        print(f"Receiver unreachable: {error}", file=sys.stderr)
        return 1
    print("Public TLS passed. Run Tesla's certificate check and confirm receiver identity before pairing.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
