"""The package's Python half over a fake compiled link: the method table, the phone object,
the tables, the transfers' arguments and progress, and the errors."""

import asyncio
import base64
import importlib
import json
import struct
import sys
import tomllib
import types
from pathlib import Path

import pytest

import veloq._link as native_link
from veloq import LinkError, Phone, Table, method_names

connect_module = importlib.import_module("veloq.connect")

REAL_NATIVE = native_link.native

ROOT = Path(__file__).resolve().parents[3]
PUBLISHED = json.loads((ROOT / "web/connect/methods.json").read_text())


class NativeError(Exception):
    """The compiled module's own error, which the package raises as `LinkError`."""


@pytest.fixture(autouse=True)
def fake_native(monkeypatch):
    module = types.SimpleNamespace(LinkError=NativeError, opened=[])

    def open_link(state, name, by, scope, show, **reach):
        module.opened.append({"state": state, "name": name, "by": by, "scope": scope, **reach})
        show(by, "ABCD-EFGH-JKLM" if by == "code" else "{}")
        return FakeLink({})

    module.open = open_link
    module.protocol_range = lambda: (2, 4)
    monkeypatch.setattr(native_link, "native", lambda: module)
    monkeypatch.setattr(connect_module, "native", lambda: module)
    return module


def doubles(values):
    return base64.b64encode(struct.pack(f"<{len(values)}d", *values)).decode()


class FakeLink:
    """Answers asks from a table of canned results and records what it was asked, as the
    compiled link does: JSON text in, JSON text out."""

    def __init__(self, answers, transfer=None):
        self.answers, self.asked, self.transfers = answers, [], []
        self.transfer = transfer or {}
        self.closed = False

    def hello(self):
        return json.dumps(hello())

    def ask(self, method, params):
        self.asked.append((method, json.loads(params)))
        result = self.answers[method]
        if isinstance(result, Exception):
            raise result
        return json.dumps(result)

    def import_paths(self, paths, confirm, progress, wait_limit):
        self.transfers.append(("import", paths, wait_limit))
        for event in self.transfer.get("events", []):
            progress(json.dumps(event))
        confirmed = confirm(json.dumps({"totals": {"new": 2}}))
        return json.dumps({"files": 2, "held": 0, "sent": 2, "confirmed": confirmed})

    def export(self, path, options, progress, wait_limit):
        self.transfers.append(("export", path, json.loads(options), wait_limit))
        for event in self.transfer.get("events", []):
            progress(json.dumps(event))
        return json.dumps({"path": path, "bytes": 3, "sha256": "ab", "rides": 1})

    def close(self):
        self.closed = True


def hello(methods=None):
    return {
        "protocol": 4,
        "app": "0.5.0",
        "device": "Test phone",
        "methods": methods if methods is not None else method_names(),
        "direct": "192.0.2.20:29170",
    }


def phone_with(answers=None, methods=None, transfer=None):
    return Phone(FakeLink(answers or {}, transfer), hello(methods))


def run(coroutine):
    return asyncio.run(coroutine)


def test_method_names_equal_the_published_names():
    assert method_names() == [m["name"] for m in PUBLISHED["methods"]]


def test_every_published_method_is_a_callable_by_its_name():
    phone = phone_with()
    for name in method_names():
        group, _, leaf = name.partition(".")
        assert callable(getattr(getattr(phone, group), leaf)), name


def test_a_call_sends_the_published_method_with_its_fields():
    phone = phone_with({"feed.summary": {"cards": 1}})
    assert run(phone.feed.summary(nowWallSeconds=5.0)) == {"cards": 1}
    assert phone._link.asked == [("feed.summary", {"nowWallSeconds": 5.0})]


def test_a_method_the_phone_does_not_answer_is_refused_before_it_is_sent():
    phone = phone_with(methods=["feed.page"])
    with pytest.raises(LinkError, match="strength.screen"):
        run(phone.strength.screen())
    assert phone._link.asked == []


def test_streams_come_back_as_a_table_with_the_streams_columns():
    streams = {
        field: doubles([])
        for field in (
            "latlng", "time", "altitude", "heartrate", "watts", "cadence",
            "velocitySmooth", "distance", "gradeSmooth", "temp", "wbal", "gap",
        )
    }
    streams["time"] = doubles([0.0, 1.0, 2.0])
    streams["heartrate"] = doubles([120.0, 121.0, 125.0])
    streams["watts"] = doubles([200.0, 210.0])  # a different length: dropped
    phone = phone_with({"activity.streams": streams})
    table = run(phone.activity.streams(id="i1", types=["time", "heartrate", "watts"]))
    assert isinstance(table, Table)
    assert table.columns == ["time", "heartrate"]
    assert len(table) == 3
    assert table["heartrate"] == [120.0, 121.0, 125.0]
    assert table.rows()[2] == {"time": 2.0, "heartrate": 125.0}
    assert table.data == {"time": [0.0, 1.0, 2.0], "heartrate": [120.0, 121.0, 125.0]}


def test_an_activity_with_no_samples_is_an_empty_table():
    streams = {f: doubles([]) for f in ("time", "heartrate")}
    table = run(phone_with({"activity.streams": streams}).activity.streams(id="i1"))
    assert len(table) == 0 and table.columns == []


def test_a_phone_error_reaches_the_caller_as_a_link_error():
    phone = phone_with({"feed.summary": NativeError("the phone refused the read: busy")})
    with pytest.raises(LinkError, match="busy"):
        run(phone.feed.summary())


def test_an_import_reports_each_event_as_a_dict_and_asks_confirm_with_the_preview(tmp_path):
    events = [{"event": "waiting", "reason": "background"}, {"event": "resumed"}]
    phone = phone_with(transfer={"events": events})
    heard, previews = [], []

    def decline(preview):
        previews.append(preview)
        return False

    summary = run(
        phone.import_files(tmp_path / "rides", confirm=decline, progress=heard.append, wait_limit=60)
    )

    assert heard == events
    assert previews == [{"totals": {"new": 2}}]
    assert summary["confirmed"] is False
    assert phone._link.transfers == [("import", [str(tmp_path / "rides")], 60)]


def test_an_import_with_no_confirm_stores_what_the_phone_scanned(tmp_path):
    summary = run(phone_with().import_files(tmp_path))
    assert summary["confirmed"] is True


def test_an_import_of_nothing_is_refused_before_the_phone_is_asked():
    phone = phone_with()
    with pytest.raises(LinkError, match="at least one"):
        run(phone.import_files())
    assert phone._link.transfers == []


def test_an_export_asks_only_the_options_given(tmp_path):
    phone = phone_with()
    run(phone.export_library(tmp_path / "out.zip", "gpx", since=1_700_000_000, sports=["Ride"]))
    assert phone._link.transfers == [
        (
            "export",
            str(tmp_path / "out.zip"),
            {"form": "gpx", "since": 1_700_000_000, "sports": ["Ride"]},
            None,
        )
    ]


def test_an_unknown_way_to_pair_is_refused_before_anything_is_shown(fake_native):
    with pytest.raises(LinkError, match="qr or code"):
        run(connect_module.connect(by="carrier pigeon"))
    assert fake_native.opened == []


def test_a_first_pairing_by_code_prints_the_code_and_names_where_it_is_kept(
    fake_native, tmp_path, monkeypatch, capsys
):
    monkeypatch.setenv("VELOQ_LINK_STATE", str(tmp_path / "state.json"))
    monkeypatch.delenv("VELOQ_LINK_PHONE", raising=False)
    monkeypatch.delenv("VELOQ_LINK_DIRECT_ONLY", raising=False)

    run(connect_module.connect(by="code", scope=("read", "import")))

    err = capsys.readouterr().err
    assert "ABCD-EFGH-JKLM" in err
    assert str(tmp_path / "state.json") in err
    opened = fake_native.opened[0]
    assert opened["by"] == "code"
    assert opened["scope"] == ["read", "import"]
    assert opened["address"] is None and opened["direct_only"] is False


def test_a_repairing_asks_again_over_a_kept_pairing_and_keeps_the_new_one(
    fake_native, tmp_path, monkeypatch, capsys
):
    state = tmp_path / "state.json"
    state.write_text("{}")
    monkeypatch.setenv("VELOQ_LINK_STATE", str(state))
    monkeypatch.delenv("VELOQ_LINK_PHONE", raising=False)
    monkeypatch.delenv("VELOQ_LINK_DIRECT_ONLY", raising=False)

    run(connect_module.connect(by="code", pair=True))
    run(connect_module.connect(by="code"))

    err = capsys.readouterr().err
    assert "ABCD-EFGH-JKLM" in err
    assert f"Paired. The pairing is kept in {state}." in err
    assert [opened["pair"] for opened in fake_native.opened] == [True, False]


def test_the_environment_names_the_address_and_direct_only_unless_given(
    fake_native, tmp_path, monkeypatch
):
    monkeypatch.setenv("VELOQ_LINK_STATE", str(tmp_path / "state.json"))
    monkeypatch.setenv("VELOQ_LINK_PHONE", "192.0.2.20:29170")
    monkeypatch.setenv("VELOQ_LINK_DIRECT_ONLY", "1")

    run(connect_module.connect(show=lambda kind, text: None))
    run(connect_module.connect(address="198.51.100.7:29170", direct_only=False, show=print))

    assert fake_native.opened[0]["address"] == "192.0.2.20:29170"
    assert fake_native.opened[0]["direct_only"] is True
    assert fake_native.opened[1]["address"] == "198.51.100.7:29170"
    assert fake_native.opened[1]["direct_only"] is False


def test_a_missing_compiled_library_is_a_link_error_naming_the_fix(monkeypatch):
    monkeypatch.undo()
    import builtins

    real_import = builtins.__import__

    def no_native(name, globals=None, locals=None, fromlist=(), level=0):
        if fromlist and "_native" in fromlist:
            raise ImportError("no compiled module")
        return real_import(name, globals, locals, fromlist, level)

    monkeypatch.setattr(builtins, "__import__", no_native)
    with pytest.raises(LinkError, match="maturin develop"):
        native_link.native()


PACKAGE = Path(__file__).resolve().parents[1]


def test_the_distribution_and_the_compiled_module_are_named_veloq():
    pyproject = tomllib.loads((PACKAGE / "pyproject.toml").read_text())
    assert pyproject["project"]["name"] == "veloq"
    assert pyproject["tool"]["maturin"]["module-name"] == "veloq._native"


def test_the_package_imports_as_veloq_with_its_connect_and_phone():
    veloq = importlib.import_module("veloq")
    assert callable(veloq.connect)
    assert veloq.Phone and veloq.LinkError


def test_the_compiled_half_is_loaded_as_veloq_native(monkeypatch):
    compiled = types.SimpleNamespace(LinkError=NativeError)
    monkeypatch.setitem(sys.modules, "veloq._native", compiled)
    # A compiled module imported by an earlier test is also an attribute of the
    # package, and `from . import _native` reads that before sys.modules.
    monkeypatch.setattr(sys.modules["veloq"], "_native", compiled, raising=False)
    assert REAL_NATIVE() is compiled


def test_a_pairing_kept_under_the_old_file_name_is_the_one_read(tmp_path, monkeypatch):
    monkeypatch.delenv("VELOQ_LINK_STATE", raising=False)
    monkeypatch.setenv("XDG_CONFIG_HOME", str(tmp_path))
    kept = tmp_path / "veloq-link-python.json"
    kept.write_text("{}")
    assert importlib.import_module("veloq.connect").state_path() == kept
