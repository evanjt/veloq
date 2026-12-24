---
title: Die Link-API
description: Wie die Methoden des Telefons benannt und erlaubt werden, die Protokollversionen, die Grenzen einer Verbindung, die Fehler, die ein Aufruf liefern kann, und was der Link nicht bietet.
sidebar:
  order: 5
translatedFrom: 29dd3e1fa09587a6532617d669453de0e9e3a1fb
claims:
  - says: Every method has a name, a right it needs, whether it writes, and a description, and the table is generated from the engine's.
    proof: web/connect/methods.json
  - says: The generated schema files are produced from the engine's table of methods.
    proof: scripts/generate-link-schema.mjs
  - says: The phone and a client each name a range of protocol versions in link.hello and speak the highest both hold.
    proof: modules/veloqrs/rust/veloq-link/src/request.rs
  - says: Replies are binary frames from protocol version 3.
    proof: modules/veloqrs/rust/veloq-link/src/request.rs#FRAMED_FROM
  - says: A frame carries up to 16 KiB behind a 10-byte header, and a reply over a size is gzipped first.
    proof: modules/veloqrs/rust/veloq-link/src/frames.rs
  - says: A connection holds sixteen asks outstanding and answers busy to the next.
    proof: modules/veloqrs/rust/veloq-link/src/request.rs#MAX_OUTSTANDING
  - says: An export is read at most 1 MiB at a time.
    proof: modules/veloqrs/rust/veloq-link/src/request.rs#EXPORT_READ_BYTES
  - says: A list answers at most 100 rows a page.
    proof: modules/veloqrs/rust/veloqrs/src/remote/protocol/params.rs#MAX_PAGE
  - says: A request on a device that holds no link is refused as not linked.
    proof: modules/veloqrs/rust/veloqrs/src/remote/scope.rs
  - says: A call for a right the device was not given is refused as not permitted, naming the missing right.
    proof: modules/veloqrs/rust/veloqrs/src/remote/tests/scope.rs
  - says: A write while the phone is locked answers phone locked.
    proof: modules/veloqrs/rust/veloqrs/src/remote/service.rs#PHONE_LOCKED
  - says: A device always holds the read right, and the athlete adds edit, import and delete.
    proof: modules/veloqrs/rust/veloqrs/src/remote/scope.rs
  - says: A pairing with no common protocol version is answered version.
    proof: modules/veloqrs/rust/veloq-link/src/request.rs#VERSION
  - says: A method the phone does not have is answered unknown method.
    proof: modules/veloqrs/rust/veloqrs/src/remote/pairing.rs
  - says: A request with an id a frame cannot carry is refused as bad id.
    proof: modules/veloqrs/rust/veloq-link/src/request.rs#BAD_ID
---
Alles, was die Connect-Seite, der Befehl `veloq` und das Python-Paket tun, ist ein Aufruf einer benannten Methode auf dem Telefon. Diese Seite sagt, was ein Skriptautor über diese Aufrufe wissen muss. Es ist keine Weboberfläche: Das Telefon bietet keine Adresse an, an die du eine Anfrage schicken könntest.

## Keine Webadresse

Es gibt keine HTTP- oder REST-Schnittstelle und keinen Server auf deinem Computer, der deine Daten hält. Ein Skript erreicht das Telefon über den [Befehl `veloq`](../the-veloq-command/), das [Python-Paket](../scripts-in-python-and-a-shell/) oder den Rust-Client, und jeder davon nutzt den verschlüsselten Link, der unter [was der Link sendet](../../../connect/advanced/what-the-link-sends/) beschrieben ist.

## Methoden

Eine Methode hat einen Namen wie `feed.page`, das Recht, das sie braucht, die Angabe, ob sie schreibt, und eine Beschreibung. `veloq methods` listet jede Methode eines Telefons mit ihrem Recht, und `veloq get METHOD '{"limit":5}'` und `veloq call` führen eine mit ihren Parametern als JSON aus.

Die Tabelle gehört der Engine. Die Methodenliste, die TypeScript-Typen und das JSON-Schema werden daraus erzeugt, eine Methode, die in der Engine dazukommt, erscheint also in allen dreien.

Jeder Aufruf braucht eines von vier Rechten, die die Athletin oder der Athlet beim Verknüpfen vergibt:

| Recht | Erlaubt einem Gerät |
|---|---|
| read | Alle Lesezugriffe und den Export der Bibliothek. Ein Gerät hat es immer |
| edit | Umbenennen, Ausschließen, Einstellungen ändern und Abschnitte bearbeiten |
| import | Aktivitätsdateien hereinzubringen |
| delete | Einen Abschnitt, ein Krafttraining oder ein Label von allen Aktivitäten zu entfernen |

Keine Methode löscht eine Aktivität.

## Protokollversionen

Das Telefon und ein Client nennen jeweils die neueste und die älteste Version, die sie sprechen, in `link.hello`, das zuerst gesendet wird, und verständigen sich auf die höchste, die beide haben. Die aktuelle Version ist {{fact link.protocol}}, und die älteste, die das Telefon noch beantwortet, ist {{fact link.oldestProtocol}}. Ein Client, der älter ist als die älteste Version des Telefons, oder ein Telefon, das älter ist als der Client, bekommt gesagt, dass es aktualisieren soll.

Ab Version 3 ist eine Antwort eine Reihe binärer Frames: Jeder trägt bis zu 16 KiB hinter einem Header von 10 Byte, und eine lange Antwort wird vor dem Zerteilen mit gzip komprimiert.

## Grenzen

- Eine Verbindung hält {{fact link.asksOutstanding}} offene Anfragen. Die nächste wird mit `busy` beantwortet und nicht ausgeführt.
- Eine Liste antwortet mit höchstens {{fact link.pageRows}} Zeilen pro Seite. Frag nach der nächsten Seite, um weiterzulesen.
- Ein Export wird höchstens 1 MiB auf einmal gelesen.

## Fehler

| Die Antwort | Bedeutet |
|---|---|
| `not linked` | Das Telefon hat keinen Link für dieses Gerät, oder der Link wurde beendet |
| `not permitted: this device has no X scope` | Der Aufruf braucht ein Recht, das dem Gerät nicht gegeben wurde |
| `phone locked` | Ein Schreibzugriff, während Veloq auf dem Telefon nicht vor dir geöffnet ist |
| `unknown method: NAME` | Das Telefon hat keine Methode dieses Namens |
| `busy` | {{fact link.asksOutstanding}} Anfragen waren schon offen |
| `bad id` | Die ID der Anfrage ist eine, die ein Frame nicht tragen kann |
| `version` | Die beiden Seiten haben keine gemeinsame Protokollversion |
