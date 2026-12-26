---
title: "Connect"
description: "Przeglądarka albo terminal na komputerze czytające i edytujące bibliotekę na telefonie oraz szczegóły pod nimi."
sidebar:
  order: 6
translatedFrom: 5960fb1c886d1298699b9102b0cdf7eea537ff0f
claims:
  - says: Connect is not behind an experimental switch, and its row in Settings is always shown.
    proof: src/features/settings/screens/SettingsTabScreen.tsx
  - says: There is no account, no cloud copy and no login on the Connect page; the phone answers over one encrypted channel.
    proof: web/connect/index.html
---

Connect pozwala komputerowi patrzeć na twoją bibliotekę i ją zmieniać, podczas gdy biblioteka zostaje na telefonie. Nie ma konta ani kopii na serwerze Veloq: strona, polecenie `veloq` i pakiet Pythona pytają twój telefon jednym zaszyfrowanym kanałem między dwoma urządzeniami.

Strona jest pod veloq.fit/connect, a łączysz ją, skanując telefonem kod.

## Zacznij tutaj

- [Łączenie komputera](linking-a-computer/): zeskanuj kod, wybierz, co komputer może robić, i zabierz połączenie z powrotem.
- [Wycieczka po Connect](a-tour-of-connect/): strony, co dodaje szeroki ekran i co zostaje tylko na telefonie.
- [Import i eksport na komputerze](import-and-export-on-a-computer/): wrzuć folder aktywności albo wyjmij bibliotekę.
- [Gdy połączenie się nie tworzy](when-the-link-does-not-form/): co znaczy każdy komunikat.

## Szczegóły

Co liczą strony analiz, jak laboratorium detekcji próbuje ustawień, co przechodzi przez połączenie, jak uruchomić własny przekaźnik i klawisze.


- [Strony analiz](advanced/the-analysis-pages/)
- [Laboratorium detekcji](advanced/the-detection-lab/)
- [Co wysyła połączenie](advanced/what-the-link-sends/)
- [Uruchamianie własnego przekaźnika](advanced/running-your-own-relay/)
- [Skróty klawiszowe](advanced/keyboard-shortcuts/)
