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


def help_text(name: str) -> str:
    """A method's doc, its parameters and an example call, as `help()` shows them."""
    method = METHODS[name]
    lines = [method["doc"], ""]
    if method["fields"]:
        lines.append("Parameters:")
        for field in method["fields"]:
            lines.append(_field_line(field))
    else:
        lines.append("Parameters: none.")
    args = ", ".join(f"{key}={_literal(value)}" for key, value in method["example"].items())
    lines += ["", "Example:", f"    await phone.{name}({args})"]
    return "\n".join(lines)


def _field_line(field: dict) -> str:
    """One parameter: its name, then its type, unit and whether it is required, then its doc."""
    facts = [field["type"]] + ([field["unit"]] if field["unit"] else [])
    facts.append("required" if field["required"] else "optional")
    line = f"{'  ' * (field['depth'] + 1)}{field['name']} ({', '.join(facts)})"
    return f"{line}: {field['doc']}" if field["doc"] else line


def _literal(value) -> str:
    """A value spelled as the Python literal that a call takes for it."""
    if isinstance(value, bool):
        return "True" if value else "False"
    if value is None:
        return "None"
    if isinstance(value, list):
        return "[" + ", ".join(_literal(item) for item in value) + "]"
    if isinstance(value, dict):
        return "{" + ", ".join(f"{json.dumps(k)}: {_literal(v)}" for k, v in value.items()) + "}"
    return json.dumps(value)
