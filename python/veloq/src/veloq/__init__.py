"""Pair with Veloq, read the library, import rides and export them, over the link.

One callable per published method, named as the method is, and an activity's streams as a
table. The protocol, the pairing, the local scan and transfers that outlast the phone leaving
the front are the Rust link library's, compiled into this package.
"""

from ._link import LinkError
from .connect import connect, discover, protocol_range
from .connect import show as show_pairing
from .methods import method_names
from .phone import Phone
from .tables import Table

__all__ = [
    "LinkError",
    "Phone",
    "Table",
    "connect",
    "discover",
    "method_names",
    "protocol_range",
    "show_pairing",
]
