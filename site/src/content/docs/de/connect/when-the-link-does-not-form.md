---
title: Wenn die Verknüpfung nicht zustande kommt
description: Was jede Meldung auf der Seite bedeutet und was du dagegen tun kannst.
sidebar:
  order: 5
translatedFrom: f82f5a47e2284351352743020d27e82c38931bba
claims:
  - says: Writes need Veloq in front on the phone, and a write while it is locked answers that the phone is locked.
    proof: modules/veloqrs/rust/veloqrs/src/remote/service.rs#PHONE_LOCKED
  - says: A wake lets the phone answer reads for a short window while Veloq is not open.
    proof: src/features/settings/lib/deviceLink/remoteLink.ts#WAKE_WINDOW_MS
  - says: There is no relay of data, so if the two devices cannot form a direct path the link does not work.
    proof: modules/veloqrs/rust/veloq-link/src/lib.rs
  - says: A link code lasts two minutes and can be used once.
    proof: modules/veloqrs/rust/veloq-link/src/pairing.rs#PAIRING_TTL_SECS
  - says: A link lapses after thirty days without a connection.
    proof: modules/veloqrs/rust/veloq-link/src/pairing.rs#LINK_TTL_SECS
  - says: A page and a phone that do not speak the same version of the link say which one to update.
    proof: web/connect/link.ts
  - says: Clearing the browser's data makes the page forget its link.
    proof: web/connect/session.ts
---

Das meiste, was bei Connect schiefgeht, ist eines von dreien: Das Telefon ist nicht offen, der Code ist veraltet, oder die beiden Geräte finden einander nicht. Die Meldungen unten sind die Worte auf der Seite und auf dem Telefon.

{{walk connect-read-errors}}

## Die Seite und das Telefon

| Du siehst | Das bedeutet | Das kannst du tun |
|---|---|---|
| **Open Veloq on your phone and keep it unlocked** | Das Telefon antwortet nicht. | Öffne Veloq und lass es im Vordergrund. Die Seite verbindet sich von selbst. |
| **Open Veloq on your phone to change this** | Lesen geht aus der Kopie oder nach einem kurzen Wecken, aber eine Änderung braucht die App im Vordergrund. | Öffne Veloq auf dem Telefon und mach es noch einmal. |
| **Needs your phone** | Diese Seite ist nicht in der Kopie auf diesem Computer. | Öffne Veloq auf dem Telefon. |
| **Not a valid link code, or it has expired**, auf dem Telefon | Der Code ist über {{fact link.pairingSeconds}} Sekunden alt oder wurde schon benutzt. | Hol dir auf der Seite einen neuen Code und scanne noch einmal. |
| **Update Veloq on your phone** | Veloq auf dem Telefon ist älter, als die Seite versteht. | Aktualisiere Veloq und lade dann die Seite neu. |
| **Reload this page** | Veloq auf dem Telefon ist neuer als die Seite. | Lade neu. Bleibt es so, ist die neuere Seite noch nicht online. |
| **This browser cannot link to the phone** | Der Browser kann die Verbindung nicht herstellen oder seinen Schlüssel nicht behalten. | Nimm ein aktuelles Chrome, Edge oder Firefox. |
| **This browser forgot its link** | Seine gespeicherten Daten wurden gelöscht. | Scanne noch einmal. |

{{walk connect-phone-behind}}

## Verknüpft, aber die Seite wartet

Eine Verknüpfung braucht für die meisten Dinge ein offenes Telefon. Lesen aus der Kopie geht auch ohne, und ein Push kann das Telefon für ein paar Sekunden wecken, damit es bringt, was sich geändert hat. Schreiben, Importe und Exporte brauchen immer ein geöffnetes Veloq im Vordergrund.

Auf einem iPhone zeigt ein Wecken, das nicht ankommt, stattdessen eine Benachrichtigung zum Antippen.

Nachdem du die Verbindung auf dem Telefon getrennt hast, oder wenn das Telefon eine Weile nicht erreichbar war, bietet die Seite **Handy benachrichtigen** an. Sie bittet den Helfer, auf dem Telefon eine Benachrichtigung zu zeigen, die du antippst, um Veloq zu öffnen. Die Seite sagt, wann die Anfrage gesendet wurde. Der Helfer erlaubt eine solche Benachrichtigung am Tag für jede Verknüpfung, also wird ein zweiter Druck am selben Tag abgelehnt, und die Seite sagt das.

## Die beiden Geräte finden einander nicht

Veloq nutzt keinen Server, der deine Daten trägt. Die Geräte treffen sich über einen Helfer, der sie einander vorstellt, und sprechen dann direkt miteinander. Entsteht kein direkter Weg, funktioniert die Verknüpfung nicht, und es gibt kein Ausweich-Relay.

- Bring zuerst beide ins selbe WLAN. Der Rat der Seite selbst, wenn sie das Telefon nicht erreicht, ist derselbe.
- Prüfe unter **{{label remoteLink.title}}**, **{{label remoteLink.advancedTitle}}**, dass **{{label remoteLink.directTitle}}** an ist. Standardmäßig ist es das. Das Telefon zeigt dort jede Adresse, unter der es antwortet, jeweils mit eigenem **{{label remoteLink.directAddressCopy}}**.
- Über ein VPN hat das Telefon mehr als eine Adresse, und der Computer erreicht nur einige davon. Sagt die Seite, dass das Telefon nicht geantwortet hat, bietet sie ein Feld für eine Adresse an: Gib eine ein, die das Telefon zeigt, und die Seite wählt sie sofort an. Der Befehl `veloq` nimmt dieselbe Adresse mit `--phone ADDR:PORT`.
- Ein Firmen- oder Gastnetz, das Geräte voneinander abschottet, blockiert einen direkten Weg.
- Einen Heimcomputer von einem Telefon im Mobilfunknetz aus zu erreichen, wurde nicht gemessen, deshalb verspricht Veloq es nicht.

## Eine Verknüpfung, die erloschen ist

Eine Verknüpfung erlischt nach {{fact link.idleDays}} Tagen ohne Verbindung. Die Seite braucht dann einen neuen Scan. Du kannst auf dem Telefon unter **{{label remoteLink.title}}** auch einen Browser entfernen, und die Seite bittet dann darum, erneut verknüpft zu werden.

[Einen Computer verknüpfen](../linking-a-computer/) hat die Schritte.
