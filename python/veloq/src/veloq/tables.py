"""Streams as tabular data: a table of equal-length columns, with no dependency."""

import base64
import struct

STREAM_FIELDS = (
    "altitude", "heartrate", "watts", "cadence", "velocitySmooth",
    "distance", "gradeSmooth", "temp", "wbal", "gap",
)


class Table:
    """Named columns of equal length. `rows()` gives them a row at a time."""

    def __init__(self, columns: dict[str, list]):
        lengths = {len(values) for values in columns.values()}
        if len(lengths) > 1:
            raise ValueError("a table's columns are all one length")
        self.data = {name: list(values) for name, values in columns.items()}

    @property
    def columns(self) -> list[str]:
        return list(self.data)

    def __len__(self) -> int:
        return len(next(iter(self.data.values()), []))

    def __getitem__(self, name: str) -> list:
        return self.data[name]

    def rows(self) -> list[dict]:
        return [{name: values[at] for name, values in self.data.items()} for at in range(len(self))]

    def to_pandas(self):
        """A pandas DataFrame, when pandas is installed."""
        import pandas

        return pandas.DataFrame(self.data)

    def __repr__(self) -> str:
        return f"Table({len(self)} rows, columns {self.columns})"


def doubles(text: str) -> list[float]:
    """A run of 64-bit floats the engine wrote as little-endian bytes in base64."""
    raw = base64.b64decode(text or "")
    return list(struct.unpack(f"<{len(raw) // 8}d", raw[: len(raw) // 8 * 8]))


def streams_table(streams: dict) -> Table:
    """The streams answer as a table on its time axis. A stream of another length than
    the time axis, or an empty one, is left out rather than set against the wrong samples."""
    time = doubles(streams.get("time", ""))
    if not time:
        return Table({})
    columns = {"time": time}
    for field in STREAM_FIELDS:
        values = doubles(streams.get(field, ""))
        if len(values) == len(time):
            columns[field] = values
    return Table(columns)
