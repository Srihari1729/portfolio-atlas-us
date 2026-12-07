"""Loopback-only entry point for Portfolio Atlas US."""
import argparse
import csv
import hmac
import json
import math
import os
import re
import secrets
import subprocess
import sys
import tempfile
import threading
import time
import webbrowser
from datetime import date
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from functools import lru_cache
from urllib.parse import parse_qs, urlsplit

import analytics
import markets
import glass_data
from offline import offline_html

ROOT = Path(__file__).resolve().parent
DATA = Path(os.environ.get("ATLAS_DATA_DIR") or Path.home() / ".portfolio-atlas-us").expanduser().resolve()
ASSETS = ROOT / "web"
WEB = {"/": ("index.html", "text/html")}
for extension, mime in (("js", "text/javascript"), ("css", "text/css")):
    WEB.update({"/" + p.name: (p.name, mime) for p in ASSETS.glob("*." + extension) if p.is_file() and not p.is_symlink()})
for asset, mime in (("atlas.svg", "image/svg+xml"), ("dm-sans.woff2", "font/woff2"), ("instrument-serif.woff2", "font/woff2")):
    WEB["/assets/" + asset] = ("assets/" + asset, mime)
CORE_ROUTES = {"/api/" + k: k for k in ("snapshot", "benchmarks", "release", "analytics", "history", "etfs")}
CORE_ROUTES["/data/fund-holdings.json"] = "fundholdings"
LOCK = threading.RLock()
TOKEN = secrets.token_urlsafe(32)
JOBS = {"market": {"busy": False}, "broker": {"busy": False}}
MAX_BODY = 20 * 1024 * 1024


def read_data(name, default):
    try:
        return json.loads((DATA / name).read_text(encoding="utf-8"))
    except FileNotFoundError:
        return default


def write_data(name, value):
    with tempfile.NamedTemporaryFile(dir=DATA, delete=False, mode="w", encoding="utf-8") as f:
        try:
            json.dump(value, f, separators=(",", ":"), allow_nan=False)
            f.flush()
            os.fsync(f.fileno())
        except BaseException:
            os.unlink(f.name)
            raise
    os.replace(f.name, DATA / name)


def account():
    broker = read_data("broker.json", None)
    if broker is None:
        return "report", None
    key = broker.get("account_key", "")
    if not re.fullmatch(r"[a-zA-Z0-9_-]{8,128}", key):
        raise ValueError("The saved broker snapshot is invalid. Sync Robinhood again.")
    return key, broker


def settings(key):
    return read_data("profile-" + key + ".json", {"overrides": {}, "plans": {}})


def symbols_for(profile, broker):
    events = profile.get("activity", {}).get("events", [])
    symbols = {e["symbol"] for e in events if e["symbol"]}
    symbols.update(p["symbol"] for p in (broker or {}).get("positions", []))
    symbols.update(profile["plans"])
    dates = [e["date"] for e in events] + [f["date"] for f in (broker or {}).get("fills", [])]
    return sorted(symbols), min(dates, default=None)


def file_stamp(path):
    try:
        stat = path.stat()
        return (stat.st_mtime_ns, stat.st_size)
    except FileNotFoundError:
        return None


@lru_cache(maxsize=1)
def market_snapshot(stamp):
    return markets.load_market(DATA / "market")


def market_stamp():
    return tuple(file_stamp(DATA / "market" / f) for f in ("us-market-v1.json", "us-valuations.json", "session-us.json"))


def market_data():
    return market_snapshot(market_stamp())


def state_data(key, broker, profile, market):
    jobs = {name: dict(value) for name, value in JOBS.items()}
    activity = profile.get("activity", {})
    positions = broker["positions"] if broker else None
    cutoff = profile.get("through") or date.today().isoformat()
    if broker:
        cutoff = min(cutoff, broker["as_of"][:10])
    analysis = analytics.analyze(positions, (broker or {}).get("cash"), activity, market,
                                 overrides=profile["overrides"], history_complete=profile.get("complete", False),
                                 as_of=cutoff, broker_total=(broker or {}).get("total_value"))
    purchase = analytics.purchase_comparison((broker or {}).get("fills", []), market,
                                             as_of=(broker or {}).get("as_of"),
                                             fills_complete=(broker or {}).get("fills_complete", False))
    broker_summary = None
    if broker:
        broker_summary = {k: broker.get(k) for k in ("as_of", "account", "cash", "total_value", "warnings")}
        broker_summary["fills"] = [f for f in broker.get("fills", []) if f.get("recurring")][-1500:]
    events = activity.get("events", [])
    return {"account_key": key, "broker": broker_summary, "analysis": analysis, "purchase": purchase, "plans": profile["plans"],
            "overrides": profile["overrides"], "jobs": jobs, "market": {k: market.get(k) for k in ("as_of", "pulse", "etfs", "errors", "warnings")},
            "report": {"count": len(events), "complete": profile.get("complete", False), "through": profile.get("through"),
                       "from": events[0]["date"] if events else None, "to": events[-1]["date"] if events else None,
                       "issues": activity.get("issues", [])}}


def state():
    with LOCK:
        key, broker = account()
        return state_data(key, broker, settings(key), market_data())


@lru_cache(maxsize=1)
def cached_core(key, profile_stamp, broker_stamp, market_stamp):
    current, broker = account()
    if key != current:
        raise ValueError("Account changed. Reload the dashboard.")
    profile = settings(key)
    market = market_data()
    us = state_data(key, broker, profile, market)
    return glass_data.glass_core(us, market, profile, broker)


def core():
    with LOCK:
        key, _ = account()
        return cached_core(key, file_stamp(DATA / ("profile-" + key + ".json")), file_stamp(DATA / "broker.json"),
                           market_stamp())


def private_copy():
    import glass_research
    with LOCK:
        data = core()
        market = market_data()
        us = state()
        payloads = {route: data[name] for route, name in CORE_ROUTES.items()}
        payloads.update({"/api/state": us, "/api/session-market": glass_research.session_market(DATA / "market", market)})
        for position in us["analysis"]["positions"]:
            symbol = position["symbol"]
            for kind in ("chart", "financials", "news", "composition"):
                record = glass_research.cached_research(DATA / "market", market, symbol, kind)
                if record:
                    payloads["/api/research/" + symbol + "/" + kind] = record
        return offline_html(ASSETS, payloads, us["account_key"])


def start_job(name, work):
    if JOBS[name]["busy"]:
        return
    JOBS[name] = {"busy": True}
    def run():
        try:
            message = work()
        except Exception as e:
            message = "Update failed. " + (str(e) if isinstance(e, ValueError) else "Check your connection and try again.")
        with LOCK:
            JOBS[name] = {"busy": False, "message": message, "finished": time.time()}
    threading.Thread(target=run, daemon=True).start()


def change(route, body):
    with LOCK:
        key, broker = account()
        if body.get("account_key") != key:
            raise ValueError("The active account changed. Reload the page before saving.")
        profile = settings(key)
        if route == "/api/market":
            symbols, start = symbols_for(profile, broker)
            def refresh():
                result = markets.refresh_market(DATA / "market", symbols=symbols, start_date=start)
                if not result.get("as_of"):
                    return "Market prices are unavailable. Try again later."
                import glass_research
                glass_research.refresh_session(DATA / "market", result, symbols=symbols)
                return "Market refresh finished."
            start_job("market", refresh)
        elif route == "/api/broker":
            if not sys.stdin.isatty():
                raise ValueError("Open a terminal in the app folder and run python3 broker.py (Windows: py -3 broker.py). Then reload.")
            def sync():
                result = subprocess.run([sys.executable, str(ROOT / "broker.py")], cwd=ROOT)
                if result.returncode:
                    raise ValueError("Robinhood sync did not finish. See the launcher terminal for details.")
                return "Broker snapshot updated."
            start_job("broker", sync)
        elif route == "/api/activity":
            if not isinstance(body.get("csv"), str) or type(body.get("complete")) is not bool:
                raise ValueError("Choose an activity CSV and confirm its coverage.")
            try:
                parsed = analytics.parse_activity(body["csv"])
            except csv.Error as e:
                raise ValueError("The file contains invalid CSV.") from e
            try:
                through = date.fromisoformat(body.get("through", ""))
            except (ValueError, TypeError) as e:
                raise ValueError("Choose the end date you requested from Robinhood.") from e
            if through > date.today() or any(event["date"] > through.isoformat() for event in parsed["events"]):
                raise ValueError("The report end date must cover the activity and cannot be in the future.")
            profile.update(activity=parsed, complete=body["complete"], through=through.isoformat())
            write_data("profile-" + key + ".json", profile)
        elif route in ("/api/sleeve", "/api/plan"):
            symbol = str(body.get("symbol", "")).upper().strip()
            if not re.fullmatch(r"[A-Z][A-Z0-9.-]{0,14}", symbol):
                raise ValueError("Enter a US ticker symbol.")
            if route == "/api/sleeve":
                sleeve = body.get("sleeve")
                if sleeve == "auto":
                    profile["overrides"].pop(symbol, None)
                elif sleeve in analytics.SLEEVES:
                    profile["overrides"][symbol] = sleeve
                else:
                    raise ValueError("Choose a valid holding group.")
            elif body.get("remove") is True:
                profile["plans"].pop(symbol, None)
            else:
                amount, frequency = body.get("amount"), body.get("frequency")
                if type(amount) not in (int, float) or not math.isfinite(amount) or not .01 <= amount <= 10000000:
                    raise ValueError("Enter an amount between $0.01 and $10 million.")
                if frequency not in ("Weekly", "Every two weeks", "Monthly"):
                    raise ValueError("Choose a contribution frequency.")
                profile["plans"][symbol] = {"amount": round(amount, 2), "frequency": frequency}
            write_data("profile-" + key + ".json", profile)
        else:
            raise ValueError("Unknown action.")
    return {"ok": True}


class LocalServer(ThreadingHTTPServer):
    request_queue_size = 128


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def send_data(self, status, payload, mime="application/json"):
        data = payload if isinstance(payload, bytes) else json.dumps(payload, allow_nan=False).encode()
        self.send_response(status)
        self.send_header("Content-Type", mime + ("; charset=utf-8" if mime != "image/svg+xml" else ""))
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("X-Frame-Options", "DENY")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("Content-Security-Policy", "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'")
        self.end_headers()
        self.wfile.write(data)

    def allowed(self, private=False, write=False):
        host = "127.0.0.1:" + str(self.server.server_port)
        origin = self.headers.get("Origin")
        if self.headers.get("Host") != host or (origin and origin != "http://" + host):
            self.send_data(403, {"error": "Local access only."})
            return False
        if private and not hmac.compare_digest(self.headers.get("X-Atlas-Session", "").encode(), TOKEN.encode()):
            self.send_data(401, {"error": "Open the private launch link from the terminal."})
            return False
        if write and (origin != "http://" + host or self.headers.get_content_type() != "application/json"):
            self.send_data(403, {"error": "Open this action from the local dashboard."})
            return False
        return True

    def do_GET(self):
        url = urlsplit(self.path)
        route = url.path
        if not self.allowed(private=route.startswith(("/api/", "/data/"))):
            return
        if route in WEB:
            filename, mime = WEB[route]
            return self.send_data(200, (ASSETS / filename).read_bytes(), mime)
        try:
            if route == "/api/state":
                return self.send_data(200, state())
            if route in CORE_ROUTES:
                return self.send_data(200, core()[CORE_ROUTES[route]])
            if route == "/api/session-market":
                import glass_research
                return self.send_data(200, glass_research.session_market(DATA / "market", market_data()))
            if route == "/api/offline":
                return self.send_data(200, private_copy(), "text/html")
            research = re.fullmatch(r"/api/research/([A-Z0-9.\-]{1,16})/(chart|financials|news|composition)", route)
            if research:
                import glass_research
                symbol, kind = research.groups()
                return self.send_data(200, glass_research.research(DATA / "market", market_data(), symbol, kind,
                                      refresh=parse_qs(url.query).get("refresh") == ["1"]))
        except (ValueError, OSError, KeyError, TypeError) as e:
            print("Could not serve", route.split("/")[1], type(e).__name__, file=sys.stderr)
            return self.send_data(422, {"error": "Could not read the local data. Check coverage or sync again."})
        self.send_data(404, {"error": "Unknown page."})

    def do_POST(self):
        if not self.allowed(private=True, write=True):
            return
        try:
            size = int(self.headers.get("Content-Length", "-1"))
            if not 0 < size <= MAX_BODY:
                return self.send_data(413, {"error": "The report exceeds the 20 MB request limit."})
            data = json.loads(self.rfile.read(size))
            if not isinstance(data, dict):
                raise ValueError("Expected a JSON object.")
            self.send_data(200, change(self.path, data))
        except (ValueError, UnicodeError) as e:
            self.send_data(400, {"error": str(e)})
        except OSError:
            self.send_data(500, {"error": "The app could not save data to your private folder."})


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--no-browser", action="store_true")
    args = parser.parse_args()
    if DATA == ROOT or ROOT in DATA.parents:
        raise SystemExit("Choose a private data folder outside the application checkout.")
    os.umask(0o077)
    DATA.mkdir(mode=0o700, parents=True, exist_ok=True)
    try:
        server = LocalServer(("127.0.0.1", int(os.environ.get("ATLAS_PORT", "4207"))), Handler)
    except OSError as e:
        raise SystemExit("Port 4207 is unavailable. Use the existing launcher, or set ATLAS_PORT to another port.") from e
    url = f"http://127.0.0.1:{server.server_port}/#key={TOKEN}"
    print("Portfolio Atlas US is running on this computer. Keep this window open.\n" + url, flush=True)
    if not args.no_browser:
        webbrowser.open(url)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
