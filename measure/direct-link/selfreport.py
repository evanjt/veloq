"""Serve a page that connects to the probe and posts back what it saw.

For a browser that cannot be driven: open the printed address in it by hand,
or with the system's own `open`. The page is plain HTTP on this machine, so it
is not a secure context; the connection it makes is the same.

    python3 selfreport.py <this machine's address> [http port]
"""

import json
import os
import secrets
import subprocess
import sys
import tempfile
import time
from http.server import BaseHTTPRequestHandler, HTTPServer

from browser import IDENTITY, PROBE, SCRIPT

ADDRESS = sys.argv[1]
HTTP_PORT = int(sys.argv[2]) if len(sys.argv) > 2 else 8765
PORT = 47800

PAGE = f"""<!doctype html><meta charset="utf-8"><title>direct link probe</title><pre id="out">running</pre>
<script>
(async () => {{
  const post = (path, body) => fetch(path, {{ method: 'POST', body: JSON.stringify(body) }}).then((r) => r.json());
  let result;
  try {{
    const mine = await ({IDENTITY})();
    const given = await post('/pin', {{ fingerprint: mine }});
    result = await ({SCRIPT})(given);
  }} catch (error) {{
    result = {{ thrown: String(error) }};
  }}
  document.getElementById('out').textContent = JSON.stringify(result, null, 1);
  await post('/result', result);
}})();
</script>"""

state = {"probe": None, "log": None, "result": None}


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *_):
        pass

    def reply(self, body, kind="application/json"):
        data = body.encode()
        self.send_response(200)
        self.send_header("Content-Type", kind)
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        self.reply(PAGE, "text/html")

    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        if self.path == "/pin":
            log = tempfile.NamedTemporaryFile("r", suffix=".log", delete=False)
            state["log"] = log.name
            state["probe"] = subprocess.Popen(
                [PROBE, f"{ADDRESS}:{PORT}", secrets.token_hex(32), "--pin", body["fingerprint"]],
                stdout=open(log.name, "w"),
                stderr=subprocess.STDOUT,
            )
            time.sleep(0.4)
            listening = json.loads(open(log.name).readline())
            self.reply(
                json.dumps(
                    {
                        "address": ADDRESS,
                        "port": PORT,
                        "ufrag": listening["ufrag"],
                        "pwd": listening["pwd"],
                        "fingerprint": listening["fingerprint"],
                        "lite": True,
                        "setup": "active" if os.environ.get("PROBE_DTLS_ACTIVE") else "passive",
                        "wait": 12000,
                    }
                )
            )
        else:
            state["result"] = body
            self.reply("{}")


server = HTTPServer((ADDRESS, HTTP_PORT), Handler)
server.timeout = 1
print(f"open http://{ADDRESS}:{HTTP_PORT}/", file=sys.stderr, flush=True)
deadline = time.time() + 90
while state["result"] is None and time.time() < deadline:
    server.handle_request()
time.sleep(0.3)
if state["probe"]:
    state["probe"].terminate()
result = state["result"] or {"timedOut": True}
if state["log"]:
    result["probe"] = [
        json.loads(line) for line in open(state["log"]).read().splitlines()[1:] if line.startswith("{")
    ]
print(json.dumps(result))
