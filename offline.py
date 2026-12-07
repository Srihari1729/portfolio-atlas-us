"""Package an owner's current Glass III workspace into one offline HTML file."""
import base64
import gzip
import html
import json
import re


def encoded(data):
    return base64.b64encode(data).decode("ascii")


def offline_html(web, payloads, account_key):
    page = (web / "index.html").read_text(encoding="utf-8")
    def stylesheet(match):
        css = (web / match[1]).read_text(encoding="utf-8")
        css = re.sub(r'url\("/assets/([^"]+\.woff2)"\)',
                     lambda m: 'url("data:font/woff2;base64,' + encoded((web / "assets" / m[1]).read_bytes()) + '")', css)
        return "<style>" + css + "</style>"
    page = re.sub(r'<link rel="stylesheet" href="/([a-z-]+\.css)">', stylesheet, page)
    icon = "data:image/svg+xml;base64," + encoded((web / "assets" / "atlas.svg").read_bytes())
    page = page.replace("/assets/atlas.svg", icon)
    imports = {}
    for path in sorted(web.glob("*.js")):
        code = path.read_text(encoding="utf-8")
        code = re.sub(r"""(['"])\./([\w-]+\.js)\1""", r"'atlas/\2'", code)
        code = code.replace("/assets/atlas.svg", icon)
        imports["atlas/" + path.name] = "data:text/javascript;base64," + encoded(code.encode())
    resources = [f'<script type="application/json" id="atlas-data" data-start="heatmaps" data-account="{html.escape(account_key, quote=True)}"></script>']
    for route, value in payloads.items():
        raw = json.dumps(value, separators=(",", ":"), ensure_ascii=False, allow_nan=False).encode()
        blob = encoded(gzip.compress(raw, mtime=0))
        resources.append(f'<script type="application/octet-stream" id="atlas:{html.escape(route, quote=True)}">{blob}</script>')
    resources.append('<script type="importmap">' + json.dumps({"imports": imports}) + '</script>')
    resources.append('<script type="module">import "atlas/boot.js";</script>')
    policy = ("default-src 'none'; script-src data: 'unsafe-inline'; style-src 'unsafe-inline'; "
              "font-src data:; img-src data:; connect-src 'none'; form-action 'none'; base-uri 'none'")
    page = page.replace("<head>", f'<head><meta http-equiv="Content-Security-Policy" content="{policy}">')
    return page.replace('<script type="module" src="/boot.js"></script>', "\n".join(resources)).encode()
