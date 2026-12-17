"""The published method table, read from the file shipped beside it.

`methods.json` is a copy of the page's own table, so the methods a phone object offers by
name cannot differ from the page's.
"""

import json
from pathlib import Path

TABLE = json.loads((Path(__file__).with_name("methods.json")).read_text())
METHODS = {method["name"]: method for method in TABLE["methods"]}


def method_names() -> list[str]:
    """Every published method, in the order the table lists them."""
    return list(METHODS)
