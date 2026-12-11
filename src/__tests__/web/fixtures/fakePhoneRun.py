"""Run a script under a fake phone: the package's compiled link is replaced by a loopback
object, so the pairing and reads reach no network.

Usage: fakePhoneRun.py SCRIPT REPORT. The script runs as `__main__`, unedited. The fake
link pairs by the one code it shows, answers `feed.page`, and records how the script
paired, what it asked and whether it closed. REPORT is written as JSON.
"""

import json
import runpy
import sys
import types

CODE = "ABCD-EFGH-JKLM"
report = {"by": None, "shown": None, "asked": [], "closed": False}


class FakeLinkError(Exception):
    pass


class FakeLink:
    def hello(self):
        return json.dumps({"protocol": 4, "methods": ["link.hello", "feed.page"], "direct": None})

    def ask(self, method, params):
        report["asked"].append(method)
        if method == "feed.page":
            return json.dumps({"cards": [{"id": "demo-1"}]})
        raise FakeLinkError(f"the fake phone was asked {method}")

    def close(self):
        report["closed"] = True


def open_link(state, name, by, scope, show, **reach):
    report["by"] = by
    show("code", CODE)
    report["shown"] = CODE
    return FakeLink()


native = types.ModuleType("veloq_link._native")
native.LinkError = FakeLinkError
native.open = open_link
native.protocol_range = lambda: (2, 4)
native.render_qr = lambda text: text
sys.modules["veloq_link._native"] = native

try:
    runpy.run_path(sys.argv[1], run_name="__main__")
finally:
    with open(sys.argv[2], "w") as out:
        json.dump(report, out)
