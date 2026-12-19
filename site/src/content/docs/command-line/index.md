---
title: Command line and scripts
description: The veloq command, its terminal dashboard, the agent server, the Python package and the link API, and the detail under them.
sidebar:
  order: 7
claims:
  - says: The veloq command, the Python package and the Connect page all ask the phone over the same encrypted link, and no method deletes an activity.
    proof: web/connect/methods.json
  - says: The veloq command and the Python package are built in the tree but not yet published to a package index.
    proof: web/connect/linkPublished.json
---

The `veloq` command and the Python package reach the library on your phone the way the Connect page does: over one encrypted channel between the two devices, with no account and no copy on a Veloq server. This topic is the detail under them.

Neither is published to a package index yet, so these pages give no install line. Both build from the Veloq source.

## The detail

- [The veloq command](advanced/the-veloq-command/)
- [The terminal dashboard](advanced/the-terminal-dashboard/)
- [Giving an agent your library](advanced/giving-an-agent-your-library/)
- [Scripts in Python and a shell](advanced/scripts-in-python-and-a-shell/)
- [The link API](advanced/the-link-api/)
