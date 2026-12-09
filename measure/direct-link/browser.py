"""Connect a browser to the probe with no signalling, and time it.

The page makes an offer, keeps it to itself, and sets a remote description it
builds from four things it already holds: the credentials derived from the
shared secret, the probe's certificate fingerprint, an address and a port.

    python3 browser.py chromium https://example.com/ 192.0.2.1 [options]

The first argument is `chromium`, `chrome`, `firefox` or `webkit`; the second
is the page the script runs in, which sets the origin the browser judges the
connection by; the third is the address the probe binds and the page is given.
Options: `--full` leaves `a=ice-lite` out of the description, `--wrong-pin`
pins the probe to another certificate, `--wrong-pwd` gives the page another
password, `--port N`, and `--bind ADDR` binds the probe elsewhere than the
address the page is given, for a probe behind a port redirect. Prints one JSON object with both sides' records.
"""

import json
import os
import secrets
import shutil
import subprocess
import sys
import tempfile
import time

from playwright.sync_api import sync_playwright

SCRIPT = """
async ({ address, port, ufrag, pwd, fingerprint, lite, wait, setup }) => {
  const t0 = performance.now();
  const out = { secure: isSecureContext, origin: location.origin, ua: navigator.userAgent };
  const cert = window.__cert;
  const pc = new RTCPeerConnection({ certificates: [cert], iceServers: [] });
  const channel = pc.createDataChannel('veloq');
  const offer = await pc.createOffer();
  await pc.setLocalDescription(offer);
  out.offerFingerprint = (offer.sdp.match(/a=fingerprint:(.*)/) || [])[1];
  out.localUfrag = (offer.sdp.match(/a=ice-ufrag:(.*)/) || [])[1];
  const mid = (offer.sdp.match(/a=mid:(.*)/) || [, '0'])[1].trim();
  const family = address.includes(':') ? 'IP6' : 'IP4';
  const hex = fingerprint.replace(/^sha-256 /i, '');
  const answer = [
    'v=0',
    'o=- 1 2 IN IP4 127.0.0.1',
    's=-',
    't=0 0',
    ...(lite ? ['a=ice-lite'] : []),
    'a=group:BUNDLE ' + mid,
    'm=application 9 UDP/DTLS/SCTP webrtc-datachannel',
    'c=IN ' + family + ' ' + address,
    'a=mid:' + mid,
    'a=ice-ufrag:' + ufrag,
    'a=ice-pwd:' + pwd,
    'a=fingerprint:sha-256 ' + hex,
    'a=setup:' + (setup || 'passive'),
    'a=sctp-port:5000',
    'a=max-message-size:262144',
    'a=candidate:1 1 udp 2130706431 ' + address + ' ' + port + ' typ host',
    'a=end-of-candidates',
    '',
  ].join('\\r\\n');
  try {
    await pc.setRemoteDescription({ type: 'answer', sdp: answer });
  } catch (error) {
    out.setRemote = String(error);
    return out;
  }
  out.setRemoteMs = performance.now() - t0;
  const states = [];
  pc.oniceconnectionstatechange = () => states.push([Math.round(performance.now() - t0), 'ice:' + pc.iceConnectionState]);
  pc.onconnectionstatechange = () => states.push([Math.round(performance.now() - t0), 'pc:' + pc.connectionState]);
  const opened = await new Promise((resolve) => {
    channel.onopen = () => resolve(true);
    setTimeout(() => resolve(false), wait);
  });
  out.opened = opened;
  out.openMs = performance.now() - t0;
  if (opened) {
    const echoed = new Promise((resolve) => {
      channel.onmessage = (event) => resolve(event.data);
      setTimeout(() => resolve(null), 3000);
    });
    const sent = performance.now();
    channel.send('hello');
    out.echo = await echoed;
    out.echoMs = performance.now() - sent;
  }
  out.states = states;
  out.connectionState = pc.connectionState;
  const stats = await pc.getStats();
  const rows = [...stats.values()];
  const pair = rows.find((row) => row.type === 'candidate-pair' && (row.nominated || row.selected || row.state === 'succeeded'));
  if (pair) {
    const local = rows.find((row) => row.id === pair.localCandidateId);
    const remote = rows.find((row) => row.id === pair.remoteCandidateId);
    out.pair = {
      local: local && [local.candidateType, local.protocol, local.address, local.port],
      remote: remote && [remote.candidateType, remote.protocol, remote.address, remote.port],
      rtt: pair.currentRoundTripTime,
    };
  }
  out.candidateKinds = rows.filter((row) => row.type === 'local-candidate').map((row) => row.candidateType + ' ' + row.address);
  pc.close();
  return out;
}
"""


IDENTITY = """
async () => {
  window.__cert = await RTCPeerConnection.generateCertificate({ name: 'ECDSA', namedCurve: 'P-256' });
  const probe = new RTCPeerConnection({ certificates: [window.__cert] });
  probe.createDataChannel('probe');
  const offer = await probe.createOffer();
  probe.close();
  return (offer.sdp.match(/a=fingerprint:(.*)/) || [])[1].trim();
}
"""

# Build the probe first with `cargo build` in this directory.
PROBE = os.environ.get(
    "DIRECT_LINK_PROBE",
    os.path.join(os.path.dirname(os.path.abspath(__file__)), "target/debug/direct-link-probe"),
)


def main():
    browser_name, page_url, address = sys.argv[1:4]
    options = sys.argv[4:]
    port = int(options[options.index("--port") + 1]) if "--port" in options else 47800
    with sync_playwright() as p:
        if browser_name == "chromium":
            browser = p.chromium.launch(executable_path=shutil.which("chromium"), headless=True)
        elif browser_name == "chrome":
            browser = p.chromium.launch(
                executable_path=shutil.which("google-chrome-stable"), headless=True
            )
        elif browser_name == "firefox":
            browser = p.firefox.launch(headless=True)
        else:
            browser = p.webkit.launch(headless=True)
        page = browser.new_context().new_page()
        console = []
        page.on("console", lambda message: console.append(message.text))
        page.goto(page_url)
        mine = page.evaluate(IDENTITY)
        pin = "sha-256 " + ":".join(["00"] * 32) if "--wrong-pin" in options else mine
        log = tempfile.NamedTemporaryFile("r", suffix=".log")
        bound = options[options.index("--bind") + 1] if "--bind" in options else address
        bind = f"[{bound}]:{port}" if ":" in bound else f"{bound}:{port}"
        probe = subprocess.Popen(
            [PROBE, bind, secrets.token_hex(32), "--pin", pin],
            stdout=open(log.name, "w"),
            stderr=subprocess.STDOUT,
        )
        try:
            time.sleep(float(os.environ.get('PROBE_START_WAIT', '0.4')))
            listening = json.loads(open(log.name).readline())
            result = page.evaluate(
                SCRIPT,
                {
                    "address": address,
                    "port": port,
                    "ufrag": listening["ufrag"],
                    "pwd": "0" * 64 if "--wrong-pwd" in options else listening["pwd"],
                    "fingerprint": listening["fingerprint"],
                    "lite": "--full" not in options,
                    "setup": "active" if os.environ.get("PROBE_DTLS_ACTIVE") else "passive",
                    "wait": 12000,
                },
            )
            time.sleep(0.3)
        finally:
            probe.terminate()
        result["browser"] = browser.version
        result["probe"] = [json.loads(line) for line in open(log.name).read().splitlines()[1:] if line.startswith("{")]
        if console:
            result["console"] = console[:5]
        browser.close()
    print(json.dumps(result))


if __name__ == "__main__":
    main()
