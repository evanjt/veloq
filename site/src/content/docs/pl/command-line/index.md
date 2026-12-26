---
title: "Wiersz poleceń i skrypty"
description: "Polecenie veloq, jego pulpit w terminalu, serwer agenta, pakiet Pythona i API połączenia oraz szczegóły pod nimi."
sidebar:
  order: 7
translatedFrom: e3de702ccbe93e041894c0beb3abea0d9d902106
claims:
  - says: The veloq command, the Python package and the Connect page all ask the phone over the same encrypted link, and no method deletes an activity.
    proof: web/connect/methods.json
  - says: The veloq command and the Python package are built in the tree but not yet published to a package index.
    proof: web/connect/linkPublished.json
---

Polecenie `veloq` i pakiet Pythona sięgają do biblioteki na twoim telefonie tak jak strona Connect: jednym zaszyfrowanym kanałem między dwoma urządzeniami, bez konta i bez kopii na serwerze Veloq. Ten temat to szczegóły pod nimi.

Żaden z nich nie jest jeszcze opublikowany w indeksie pakietów, więc te strony nie podają linii instalacji. Oba budują się ze źródeł Veloq.

## Szczegóły

- [Polecenie veloq](advanced/the-veloq-command/)
- [Pulpit w terminalu](advanced/the-terminal-dashboard/)
- [Oddanie agentowi swojej biblioteki](advanced/giving-an-agent-your-library/)
- [Skrypty w Pythonie i powłoce](advanced/scripts-in-python-and-a-shell/)
- [API połączenia](advanced/the-link-api/)
