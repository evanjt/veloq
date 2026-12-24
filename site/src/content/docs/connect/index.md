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

The page is at veloq.fit/connect, and you link it by scanning a code with your phone.

## Start here

- [Linking a computer](linking-a-computer/): scan a code, choose what the computer may do, and take the link away again.
- [A tour of Connect](a-tour-of-connect/): the pages, what a wide screen adds, and what stays on the phone.
- [Import and export on a computer](import-and-export-on-a-computer/): drop a folder of activities in, or take the library out.
- [When the link does not form](when-the-link-does-not-form/): what each message means.

## The detail

What the analysis pages work out, how the detection lab tries settings, what crosses the link, how to run your own relay, and the keys.


- [The analysis pages](advanced/the-analysis-pages/)
- [The detection lab](advanced/the-detection-lab/)
- [What the link sends](advanced/what-the-link-sends/)
- [Running your own relay](advanced/running-your-own-relay/)
- [Keyboard shortcuts](advanced/keyboard-shortcuts/)
