"""Does a page on a public origin reach a `.local` candidate on a private address?

    xvfb-run -a python3 browser-name.py <browser> <private address> [--page URL] [--shot FILE]

`browser` is `chromium` (the system build), `chrome` (the system Chrome) or
`firefox` (the driver's own Firefox).
The window is visible, so run it under a display. The script starts the name
responder on the interface holding the address, listens there on a UDP port
and a TCP port, opens the page, and hands the page a remote description whose
only candidate is a fresh `<uuid>.local` name. It prints one JSON object:

- `stun`: connectivity checks that reached the UDP port, and the milliseconds
  from the description to the first one. Any at all means the name resolved
  and the browser sent to the private address.
- `asked`: what the responder was asked for the name.
- `permission`: the page's `local-network-access` permission state, where the
  browser knows that name.
- `--fetch` asks for the TCP port with a plain `fetch` instead, the request the
  browser's local network rule is known to cover, and prints what it gave.
- `--fetch-first` does the `fetch` and then the candidate in one page, so with
  `--press block` it shows what the candidate does once access was refused.
- `--shot FILE` saves the whole display two seconds in, to read a prompt off.
- `--press block|allow` clicks that button of Chromium's prompt three seconds
  in, at its place in a 1400 by 900 display.
"""

import json
import os
import socket
import subprocess
import sys
import tempfile
import threading
import time
import uuid

from playwright.sync_api import sync_playwright

HERE = os.path.dirname(os.path.abspath(__file__))
RESPONDER = os.path.join(HERE, "name-responder", "target", "debug", "name-responder")
BUILDS = {"chromium": "/usr/bin/chromium", "chrome": "/usr/bin/google-chrome-stable", "firefox": None}

SCRIPT = """
async ({ name, port, address, tcp, only, then }) => {
  const out = { ua: navigator.userAgent, secure: isSecureContext, origin: location.origin };
  for (const label of ['local-network-access', 'local-network', 'loopback-network']) {
    try { out['permission ' + label] = (await navigator.permissions.query({ name: label })).state; }
    catch (error) { out['permission ' + label] = 'unknown name'; }
  }
  if (only === 'fetch' || then) {
    const started = performance.now();
    const late = new Promise((done) => setTimeout(() => done('no answer in 8 s'), 8000));
    const asked = fetch('http://' + address + ':' + tcp + '/', { mode: 'no-cors' })
      .then((reply) => 'reached, ' + reply.type, (error) => String(error));
    out.fetch = await Promise.race([asked, late]);
    out.fetchMs = Math.round(performance.now() - started);
    out['permission after'] = (await navigator.permissions.query({ name: 'local-network-access' }).catch(() => ({}))).state;
    if (!then) return out;
  }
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
  pc.oniceconnectionstatechange = () => states.push([Math.round(performance.now()), pc.iceConnectionState]);
  out.describedAt = Date.now();
  try { await pc.setRemoteDescription({ type: 'answer', sdp: answer }); out.described = true; }
  catch (error) { out.described = String(error); }
  await new Promise((done) => setTimeout(done, 6000));
  out.states = states;
  for (const label of ['local-network-access', 'local-network']) {
    try { out['permission after ' + label] = (await navigator.permissions.query({ name: label })).state; }
    catch (error) {}
  }
  pc.close();
  return out;
}
"""


def drive(browser, page_url, shot, name, port, address, tcp_port, only, press):
    with sync_playwright() as driver:
        kind = driver.firefox if browser == "firefox" else driver.chromium
        options = {"headless": False}
        if BUILDS[browser]:
            options["executable_path"] = BUILDS[browser]
        window = kind.launch(**options)
        version = window.version
        page = window.new_context().new_page()
        page.set_default_timeout(30000)
        page.goto(page_url)
        if shot:
            threading.Timer(2.0, lambda: subprocess.run(["import", "-window", "root", shot])).start()
        if press:
            at = {"block": "319 228", "allow": "396 228"}[press].split()
            threading.Timer(3.0, lambda: subprocess.run(["xdotool", "mousemove", *at, "click", "1"])).start()
        result = page.evaluate(SCRIPT, {"name": name, "port": port, "address": address, "tcp": tcp_port, "only": only, "then": only == "both"})
        window.close()
    return result, version



def main():
    args = sys.argv[1:]
    browser, address = args[0], args[1]
    page_url = args[args.index("--page") + 1] if "--page" in args else "https://example.com/"
    shot = args[args.index("--shot") + 1] if "--shot" in args else None
    only = "both" if "--fetch-first" in args else "fetch" if "--fetch" in args else "rtc"
    press = args[args.index("--press") + 1] if "--press" in args else None
    name = f"{uuid.uuid4()}.local"

    udp = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    udp.bind((address, 0))
    port = udp.getsockname()[1]
    tcp = socket.socket()
    tcp.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    tcp.bind((address, 0))
    tcp.listen(8)
    checks, reached = [], []

    def hear():
        while True:
            packet, sender = udp.recvfrom(2000)
            if len(packet) >= 8 and packet[4:8] == b"\x21\x12\xa4\x42":
                checks.append((time.time() * 1000, sender[0]))

    def serve():
        while True:
            client, sender = tcp.accept()
            reached.append(sender[0])
            client.recv(2000)
            client.sendall(b"HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\nok")
            client.close()

    threading.Thread(target=hear, daemon=True).start()
    threading.Thread(target=serve, daemon=True).start()
    log = tempfile.TemporaryFile(mode="w+")
    responder = subprocess.Popen([RESPONDER, name, address, address], stdout=log)
    time.sleep(0.3)
    try:
        result, version = drive(browser, page_url, shot, name, port, address, tcp.getsockname()[1], only, press)
    finally:
        responder.kill()
        responder.wait()
    log.seek(0)

    asked = [line.split("from")[0].split("type")[1].strip() for line in log.read().splitlines() if "type" in line]
    described = result.pop("describedAt", 0)
    print(json.dumps({
        "browser": browser, "version": version, "name": name, "address": address,
        "stun": {"count": len(checks), "firstMs": round(checks[0][0] - described) if checks else None},
        "asked": {"A": asked.count("1"), "AAAA": asked.count("28")},
        "fetchReachedServer": len(reached),
        **result,
    }))


main()
