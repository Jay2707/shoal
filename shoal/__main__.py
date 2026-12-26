import argparse
import ipaddress
import logging

import uvicorn

from .auth import DEMO, demo_mode

if __name__ == "__main__":
    p = argparse.ArgumentParser(prog="shoal", description="Run the Shoal fraud detection server.")
    p.add_argument("--host", default="127.0.0.1")
    p.add_argument("--port", type=int, default=8000)
    a = p.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(message)s")
    local = a.host == "localhost" or ipaddress.ip_address(a.host).is_loopback
    if demo_mode():
        if not local:
            p.error("Set SHOAL_ADMIN_PASSWORD before listening on a public address; the demo passwords are printed in the README.")
        print("Demo sign-in:", ", ".join(f"{u} / {pw}" for u, pw in DEMO.items()))
    uvicorn.run("shoal.api:app", host=a.host, port=a.port, log_level="warning", timeout_graceful_shutdown=2)
