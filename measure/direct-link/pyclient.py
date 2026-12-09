"""Connect the Python WebRTC package to the probe with no signalling.

The same hand-built remote description as the browser test, from the package
the Python example client uses. Run it with an interpreter that has `aiortc`.

    python pyclient.py <address>
"""

import asyncio
import json
import os
import secrets
import subprocess
import sys
import tempfile
import time

from aiortc import RTCConfiguration, RTCPeerConnection, RTCSessionDescription

# Build the probe first with `cargo build` in this directory.
PROBE = os.environ.get(
    "DIRECT_LINK_PROBE",
    os.path.join(os.path.dirname(os.path.abspath(__file__)), "target/debug/direct-link-probe"),
)
ADDRESS = sys.argv[1]
PORT = 47800


async def main():
    # No STUN server: the default configuration asks a public one.
    pc = RTCPeerConnection(RTCConfiguration(iceServers=[]))
    channel = pc.createDataChannel("veloq")
    await pc.setLocalDescription(await pc.createOffer())
    lines = pc.localDescription.sdp.splitlines()
    mine = next(line.split(":", 1)[1] for line in lines if line.startswith("a=fingerprint:sha-256"))
    mid = next(line.split(":", 1)[1] for line in lines if line.startswith("a=mid:"))
    log = tempfile.NamedTemporaryFile("r", suffix=".log")
    probe = subprocess.Popen(
        [PROBE, f"{ADDRESS}:{PORT}", secrets.token_hex(32), "--pin", mine],
        stdout=open(log.name, "w"),
        stderr=subprocess.STDOUT,
    )
    try:
        time.sleep(0.4)
        listening = json.loads(open(log.name).readline())
        answer = "\r\n".join(
            [
                "v=0",
                "o=- 1 2 IN IP4 127.0.0.1",
                "s=-",
                "t=0 0",
                "a=ice-lite",
                f"a=group:BUNDLE {mid}",
                "m=application 9 UDP/DTLS/SCTP webrtc-datachannel",
                f"c=IN IP4 {ADDRESS}",
                f"a=mid:{mid}",
                f"a=ice-ufrag:{listening['ufrag']}",
                f"a=ice-pwd:{listening['pwd']}",
                f"a=fingerprint:{listening['fingerprint']}",
                "a=setup:active" if os.environ.get("PROBE_DTLS_ACTIVE") else "a=setup:passive",
                "a=sctp-port:5000",
                "a=max-message-size:262144",
                f"a=candidate:1 1 udp 2130706431 {ADDRESS} {PORT} typ host",
                "a=end-of-candidates",
                "",
            ]
        )
        opened = asyncio.Event()
        echoed = asyncio.get_running_loop().create_future()
        channel.on("open", opened.set)
        channel.on("message", lambda message: echoed.done() or echoed.set_result(message))
        began = time.perf_counter()
        await pc.setRemoteDescription(RTCSessionDescription(answer, "answer"))
        out = {}
        try:
            await asyncio.wait_for(opened.wait(), 12)
            out["openMs"] = round((time.perf_counter() - began) * 1000)
            channel.send("hello")
            out["echo"] = await asyncio.wait_for(echoed, 3)
        except TimeoutError:
            out["opened"] = False
        out["state"] = pc.connectionState
        await pc.close()
        await asyncio.sleep(0.3)
    finally:
        probe.terminate()
    out["probe"] = [json.loads(line) for line in open(log.name).read().splitlines()[1:] if line.startswith("{")]
    print(json.dumps(out))


asyncio.run(main())
