---
title: Connect
description: A browser or a terminal on your computer reading and editing the library on your phone, and the detail under it.
sidebar:
  order: 6
claims:
  - says: Connect is not behind an experimental switch, and its row in Settings is always shown.
    proof: src/features/settings/screens/SettingsTabScreen.tsx
  - says: There is no account, no cloud copy and no login on the Connect page; the phone answers over one encrypted channel.
    proof: web/connect/index.html
---

Connect lets a computer look at your library and change it, while the library stays on your phone. There is no account and no copy on a Veloq server: the page, the `veloq` command and the Python package each ask your phone, over one encrypted channel between the two devices.

This topic is the detail under that: what the analysis pages work out, how the detection lab tries settings, what crosses the link, how to run your own relay, and the keys.

## The detail

- [The analysis pages](advanced/the-analysis-pages/)
- [The detection lab](advanced/the-detection-lab/)
- [What the link sends](advanced/what-the-link-sends/)
- [Running your own relay](advanced/running-your-own-relay/)
- [Keyboard shortcuts](advanced/keyboard-shortcuts/)
