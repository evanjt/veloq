---
title: Was die Verknüpfung sendet
description: Was zwischen deinem Telefon und einem Computer übertragen wird, was jeder Helfer auf dem Weg sehen kann und was ein verknüpftes Gerät darf.
sidebar:
  order: 3
translatedFrom: 7e0fb78b2964c69974f6a7bcf57173cd8b5d26b0
claims:
  - says: Pairing proofs are an HMAC-SHA256 under the invitation's secret over the role and both certificate fingerprints, and each end then holds the other's fingerprint.
    proof: modules/veloqrs/rust/veloq-link/src/pairing.rs#proof
  - says: The relay's rooms hold two peers, take only offer, answer, ice and bye messages, and cap a message and the number a peer may send.
    proof: oauth-proxy/src/link/room.ts#SETUP_TYPES
  - says: A third peer joining a room pushes out the oldest.
    proof: oauth-proxy/src/link/room.ts#MAX_PEERS
  - says: A wake is a push the phone can answer for a few seconds, and the worker allows two quiet wakes a minute, six an hour and one visible wake a day for each link.
    proof: oauth-proxy/src/link/wake.ts#WAKE_LIMITS
  - says: A push waits at most a minute for the phone.
    proof: oauth-proxy/src/link/wake.ts#PUSH_TTL_SECS
  - says: The visible wake on an iPhone carries a fixed text and no device name or data.
    proof: oauth-proxy/src/link/wake.ts
  - says: The page's content security policy lets it talk to itself, the helper server and the map and elevation tile hosts.
    proof: web/connect/index.html
  - says: The country shown beside a connection is looked up on the phone from a table inside the app, so nothing is sent to an outside lookup, and it is approximate.
    proof: modules/veloqrs/rust/veloqrs/src/remote/country.rs
  - says: A connection holds sixteen asks outstanding and answers busy to more.
    proof: modules/veloqrs/rust/veloq-link/src/request.rs#MAX_OUTSTANDING
  - says: Reading is always given, and the right to edit, to import and to delete are each a switch on the phone, with deleting starting off.
    proof: src/features/settings/components/PairingAskSheet.tsx
  - says: No method deletes an activity.
    proof: web/connect/methods.json
  - says: The phone writes only when Veloq is in front of the athlete, and a write while the phone is locked answers that the phone is locked.
    proof: modules/veloqrs/rust/veloqrs/src/remote/service.rs
---

Connect hat keinen Server, der deine Bibliothek hält. Die Seite, der Befehl `veloq` und das Python-Paket sprechen alle über einen verschlüsselten Kanal zwischen den beiden Geräten mit deinem Telefon. Diese Seite listet auf, was sonst noch beteiligt ist und was jeder sehen kann.

{{diagram linking-a-computer}}

## Die Verknüpfung einrichten

Der Computer zeigt eine Einladung, einen QR-Code, der {{fact link.pairingSeconds}} Sekunden gilt. Dein Telefon scannt ihn und fragt dich, was das Gerät darf, bevor irgendetwas geteilt wird.

Beide Seiten beweisen dann, dass sie das Geheimnis der Einladung kennen. Jeder Beweis ist ein HMAC-SHA256 unter diesem Geheimnis über die Rolle des Absenders und beide Zertifikat-Fingerabdrücke, sodass ein für die eine Seite gemachter Beweis nie als der der anderen durchgeht. Jede Seite merkt sich dann den Fingerabdruck der anderen und lehnt ein Zertifikat ab, das nicht passt, sodass ein Fremder am Relay die Stelle keiner der beiden einnehmen kann. Ein getippter Code ist schwächer als ein QR-Code, dessen Geheimnis aus 32 Zufallsbytes besteht, die das Relay nie sieht: Der Code hat 60 Bit, und dem Relay wird der Raum genannt, den er benennt, deshalb wird jeder Rateversuch teuer gemacht, indem der Code mit Argon2id gestreckt wird, bevor Raum und Geheimnis daraus abgeleitet werden. Ein Relay, das einen Code herausfindet, kann für diese Kopplung trotzdem die Stelle jeder der beiden Seiten einnehmen.

Das Geheimnis ist beim ersten Gebrauch verbraucht, ob der Beweis gut oder schlecht war. Eine Verknüpfung hält dann {{fact link.idleDays}} Tage nach ihrer letzten Verbindung, und jede Verbindung erneuert sie.

## Wer was sieht

| Helfer | Er sieht | Er sieht nie |
|---|---|---|
| Der Raum des Relays unter `{{fact hosts.relay}}` | Das Angebot, die Antwort, die Verbindungskandidaten und einen Abschiedsgruß sowie die Adressen beider Seiten, solange der Raum offen ist | Irgendwelche Bibliotheksdaten. Der Kanal ist zwischen den beiden Geräten verschlüsselt |
| Der Weckeintrag | Den Weckschlüssel, den Push-Token des Telefons, seine Plattform, ein Ablaufdatum und die Zeiten der letzten Weckrufe | Namen, Aktivitäten, wer du bist |
| Der Push-Dienst | Dass ein Weckruf gesendet wurde, und auf einem iPhone den festen Text "A linked browser is asking to connect" | Einen Gerätenamen oder irgendwelche Daten |
| Der STUN-Server, `{{fact hosts.stun}}` | Eine Adressabfrage | Sonst nichts |
| `veloq.fit` | Dass eine statische Seite abgerufen wurde. Er liefert bei jedem Besuch auch den Code der Seite | Alles, was über die Verknüpfung gesendet wird, es sei denn, der Host wird übernommen: Er schreibt den Code, der die Bibliothek liest |

Die Seite unter `veloq.fit/connect` wird aus einer Version gebaut und täglich geprüft. Jedes Deployment schreibt eine signierte Liste des SHA-256 jeder Datei, und ein täglicher Job liest die Live-Seite zurück und schlägt bei jedem Unterschied fehl. Das findet eine veränderte Seite. Es verhindert sie nicht, und es übersieht eine Seite, die nur einem Browser ausgeliefert wird. Um dem Host gar nicht vertrauen zu müssen, führe `veloq connect` aus, das die Seite von deinem eigenen Computer aus bereitstellt.

Der Raum fasst zwei Teilnehmer, und ein dritter, der dazukommt, verdrängt den ältesten. Er nimmt vier Arten von Nachrichten an, begrenzt die Größe einer Nachricht und die Anzahl, die jeder Teilnehmer senden darf, und schließt nach zehn Minuten, sodass er nicht als Rohr für irgendetwas anderes dienen kann.

Die Content Security Policy der Seite lässt sie sich selbst, den Helferserver und die Hosts für Karten- und Höhenkacheln erreichen, und sonst nichts.

Ein Telefon und ein Computer im selben Netzwerk können sich ganz ohne das Relay verbinden, und die Verbindung steht dann als **{{label connectPage.connection.pathDirect}}**. Über das Internet steht dort **{{label connectPage.connection.pathInternet}}**. Eine Verbindung, die das Relay vermittelt hat, sagt, dass sie von **{{label connectPage.connection.setUpRelay}}** eingerichtet wurde, auf welchem Weg sie danach auch läuft. Das Relay reicht nur die Einrichtung weiter: **{{label remoteLink.howRelay}}** Es gibt kein Relay für Daten, wenn die beiden Geräte also keinen direkten Weg bilden können, funktioniert die Verknüpfung nicht.

## Das Telefon wecken

Ein verknüpfter Browser hält seine eigene Kopie und darf das Telefon bitten, zu senden, was sich geändert hat, auch wenn Veloq nicht geöffnet ist. Das ist ein Push, und der Worker hält den Weckschlüssel und den Push-Token des Telefons, solange die Verknüpfung besteht. Er begrenzt eine Verknüpfung auf zwei leise Weckrufe pro Minute und sechs pro Stunde und auf einen sichtbaren Weckruf am Tag, eine Benachrichtigung, auf die du tippst. Ein Push wartet höchstens eine Minute auf das Telefon.

Das Telefon antwortet einige Sekunden lang und liest nur. Schreiben braucht Veloq vor dir, denn eine Änderung über die Verknüpfung soll eine sein, die du sehen kannst. Ein Schreibzugriff bei gesperrtem Telefon wird abgelehnt, und die Seite sagt, du sollst Veloq auf deinem Telefon öffnen. Solange ein Computer verbunden ist, bleibt der Bildschirm des Telefons an.

## Was ein verknüpftes Gerät darf

Jede Verknüpfung hat vier Rechte, die beim Anlegen auf dem Telefon festgelegt und danach unter **{{label remoteLink.title}}** geändert werden. Lesen wird immer gewährt. Bearbeiten, Importieren und Löschen sind Schalter, und Löschen beginnt ausgeschaltet.

| Recht | Erlaubt ihm |
|---|---|
| Lesen | Die Bibliothek lesen und exportieren und die eigene Verknüpfung beenden |
| Bearbeiten | Abschnitte umbenennen, ausschließen und Einstellungen und Abschnitte ändern |
| Importieren | Aktivitätsdateien hereinholen |
| Löschen | Abschnitte, Labels und Krafttrainings entfernen |

Keine Methode löscht eine Aktivität, egal bei welchen Rechten. Die Menge der Methoden sind die {{fact link.methodCount}}, die [die API-Referenz der Verknüpfung](/api/) auflistet, im Protokoll {{fact link.protocol}}.

Eine Verbindung hält sechzehn Anfragen gleichzeitig und antwortet bei mehr mit **busy**, und jede Liste wird seitenweise gelesen.

Das Land neben jeder Verbindung auf dem Telefon wird aus einer Tabelle in der App nachgeschlagen, es wird also kein externer Dienst gefragt, und es ist ungefähr: Es gibt an, wo ein Adressblock zuerst vergeben wurde.
