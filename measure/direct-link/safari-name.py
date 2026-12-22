"""Does Safari on this Mac reach a `.local` candidate from a public page?

    python3 safari-name.py <this Mac's address> [--page URL]

Run on the Mac, beside a built `register-name`. Registers a fresh
`<uuid>.local` name for the address with the system responder, listens on a
UDP port there, drives Safari through `safaridriver` to open the page and set
a remote description whose only candidate is that name, and prints one JSON
object: the connectivity checks that reached the port and the milliseconds to
the first. Safari must allow remote automation (Settings, Developer).
"""

import json
import os
import socket
import subprocess
import sys
import threading
import time
import urllib.request
import uuid

HERE = os.path.dirname(os.path.abspath(__file__))

SCRIPT = """
const [name, port, done] = arguments;
(async () => {
  const out = { ua: navigator.userAgent, origin: location.origin };
  const pc = new RTCPeerConnection({ iceServers: [] });
  pc.createDataChannel('probe');
  const offer = await pc.createOffer();
  await pc.setLocalDescription(offer);
  const mid = (offer.sdp.match(/a=mid:(.*)/) || [, '0'])[1].trim();
  const answer = [
    'v=0', 'o=- 1 2 IN IP4 127.0.0.1', 's=-', 't=0 0', 'a=ice-lite',
    'a=group:BUNDLE ' + mid,
    'm=application 9 UDP/DTLS/SCTP webrtc-datachannel', 'c=IN IP4 0.0.0.0',
    'a=mid:' + mid, 'a=ice-ufrag:probe', 'a=ice-pwd:probeprobeprobeprobeprobe12',
    'a=fingerprint:sha-256 ' + Array(32).fill('AB').join(':'),
    'a=setup:passive', 'a=sctp-port:5000',
    'a=candidate:1 1 udp 2130706431 ' + name + ' ' + port + ' typ host',
    'a=end-of-candidates', '',
  ].join('\\r\\n');
  const states = [];
  pc.oniceconnectionstatechange = () => states.push(pc.iceConnectionState);
  out.describedAt = Date.now();
  try { await pc.setRemoteDescription({ type: 'answer', sdp: answer }); out.described = true; }
  catch (error) { out.described = String(error); }
  await new Promise((resolve) => setTimeout(resolve, 6000));
  out.states = states;
  pc.close();
  done(out);
})().catch((error) => done({ failed: String(error) }));
"""


def call(base, method, path, body=None):
    data = json.dumps(body).encode() if body is not None else None
    request = urllib.request.Request(base + path, data=data, method=method, headers={"Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(request, timeout=60) as reply:
            return json.load(reply)["value"]
    except urllib.error.HTTPError as error:
        return {"driverError": json.load(error)["value"]}


def main():
    args = sys.argv[1:]
    address = args[0]
    page_url = args[args.index("--page") + 1] if "--page" in args else "https://example.com/"
    name = f"{uuid.uuid4()}.local"
    udp = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    udp.bind((address, 0))
    port = udp.getsockname()[1]
    checks = []

    def hear():
        while True:
            packet, _ = udp.recvfrom(2000)
            if len(packet) >= 8 and packet[4:8] == b"\x21\x12\xa4\x42":
                checks.append(time.time() * 1000)

    threading.Thread(target=hear, daemon=True).start()
    register = subprocess.Popen([os.path.join(HERE, "register-name"), name, address, "40"], stdout=subprocess.DEVNULL)
    driver = subprocess.Popen(["/usr/bin/safaridriver", "-p", "47911"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    base = "http://127.0.0.1:47911"
    out = {"name": name, "address": address}
    try:
        time.sleep(2.5)
        session = call(base, "POST", "/session", {"capabilities": {"alwaysMatch": {"browserName": "safari"}}})
        if "driverError" in session:
            out["driver"] = session["driverError"]
        else:
            sid = session["sessionId"]
            out["version"] = session["capabilities"].get("browserVersion")
            call(base, "POST", f"/session/{sid}/timeouts", {"script": 30000})
            call(base, "POST", f"/session/{sid}/url", {"url": page_url})
            result = call(base, "POST", f"/session/{sid}/execute/async", {"script": SCRIPT, "args": [name, port]})
            call(base, "DELETE", f"/session/{sid}")
            described = result.pop("describedAt", 0) if isinstance(result, dict) else 0
            out.update(result if isinstance(result, dict) else {"result": result})
            out["stun"] = {"count": len(checks), "firstMs": round(checks[0] - described) if checks else None}
    finally:
        driver.kill()
        register.kill()
    print(json.dumps(out))


main()
