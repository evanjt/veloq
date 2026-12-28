---
title: Einen Computer verknüpfen
description: Scanne einen Code, und ein Browser kann deine Bibliothek lesen. Was du auf jeder Seite tippst, was du gefragt wirst und wie du es rückgängig machst.
sidebar:
  order: 2
translatedFrom: 295030c1752493f652d1075a93468799bcc89471
claims:
  - says: A removed computer's name and its changes stay for ninety days unless cleared, and its deletes, imports and exports stay for ninety days.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/link/devices.rs#REMOVED_KEEP_DAYS
  - says: Connect is not behind an experimental switch, and Linked devices is always in Settings.
    proof: src/features/settings/screens/SettingsTabScreen.tsx
  - says: A link code lasts two minutes and can be used once.
    proof: modules/veloqrs/rust/veloq-link/src/pairing.rs#PAIRING_TTL_SECS
  - says: A link lapses after thirty days without a connection, and each connection renews it.
    proof: modules/veloqrs/rust/veloq-link/src/pairing.rs#LINK_TTL_SECS
  - says: The phone asks what the browser may do before anything is shared, reading is always given, and deleting starts off.
    proof: src/features/settings/components/PairingAskSheet.tsx
  - says: The page keeps a copy of the library in the browser unless the athlete turns that off, and anyone who can use that browser can read it.
    proof: web/connect/session.ts#KEEP_COPY
  - says: A browser that is unlinked from the page can also be removed from the phone, and the phone can remove it on its own.
    proof: web/connect/shell/AccountMenu.tsx
  - says: The page says to use a current Chrome, Edge or Firefox where it cannot link.
    proof: src/i18n/locales/en-GB.json#unsupported
  - says: A day after a computer is linked, the phone posts one notification that names it and when it was linked, and removing the computer cancels that notification.
    proof: src/features/settings/lib/notifications/notificationService.ts#scheduleLinkNotice
---

Connect zeigt deine Bibliothek in einem Browser auf einem Computer, während die Bibliothek selbst auf deinem Telefon bleibt. Die Verknüpfung ist der eine Schritt, der zuerst passieren muss. Er dauert eine Minute, und du musst kein Konto anlegen.

## Auf dem Computer

Öffne **veloq.fit/connect** in einem aktuellen Chrome, Edge oder Firefox. Die Seite zeigt einen QR-Code und drei Schritte.

{{walk connect-link}}

## Auf dem Telefon

Öffne in den Einstellungen **{{label settings.groupKeeps}}**, dann **{{label remoteLink.title}}**.

{{walk settings-linked-devices}}

Tippe auf **{{label remoteLink.link}}**. Die Kamera öffnet sich als **{{label remoteLink.scanTitle}}**. Richte sie auf den Code auf dem Computer. Das Telefon nimmt einen Code {{fact link.pairingSeconds}} Sekunden lang an, und nur einmal. Die Seite zeichnet einen neuen, solange sie wartet, und ein Code, der schon benutzt wurde oder veraltet ist, wird abgelehnt.

## Was du gefragt wirst

Bevor irgendetwas geteilt wird, fragt das Telefon, was der Browser tun darf. Das Lesen deiner Bibliothek ist immer erlaubt. Die anderen Rechte sind Schalter, die für das angezeigt werden, was der Browser angefragt hat, und die Seite fragt nach allen. Bearbeiten und Importieren sind zu Beginn an, Löschen ist zu Beginn aus:

- **{{label remoteLink.allowEdit}}** erlaubt ihm, Dinge umzubenennen sowie Einstellungen und Abschnitte zu ändern.
- **{{label remoteLink.allowImport}}** erlaubt ihm, Aktivitätsdateien einzulesen.
- **{{label remoteLink.allowDelete}}** erlaubt ihm, Abschnitte, Krafteinheiten und Labels zu entfernen. Kein Recht löscht eine Aktivität.

Tippe auf **{{label remoteLink.confirm}}**, um zu verknüpfen, oder auf **{{label remoteLink.decline}}**, um abzubrechen. Der Browser wird nach Browser und System benannt, zum Beispiel Chrome unter Windows. Du kannst ihn danach umbenennen.

Nachdem die Verknüpfung steht, fragt das Telefon eventuell, ob Veloq Benachrichtigungen senden darf. So erfährt ein verknüpfter Browser vom Telefon, was sich geändert hat, wenn Veloq nicht geöffnet ist.

Einen Tag nach der Verknüpfung eines Computers sendet das Telefon eine Benachrichtigung, die ihn und den Tag der Verknüpfung nennt. Tippst du darauf, öffnet sich die Seite dieses Computers, auf der {{label remoteLink.remove}} steht. Entfernst du den Computer, wird die Benachrichtigung abgebrochen.

## Was er sehen kann

Ein verknüpfter Browser kann alles in deiner Bibliothek lesen, was seine Rechte erlauben, und das Telefon zeigt an, wer gerade liest. Auf einem Veloq-Server liegt keine Kopie. Standardmäßig behält die Seite eine Kopie im Browser, damit sie auch dann noch öffnet, wenn das Telefon nicht da ist, und im Kontomenü gibt es einen Schalter, um keine zu behalten. Die Kopie ist unter einem Schlüssel verschlüsselt, der im selben Browserspeicher liegt, sie ist also so privat wie das Konto und die Platte dieses Computers: Wer diesen Browser nutzen kann, kann sie lesen. Verknüpfe auf einem gemeinsam genutzten Computer nur für eine Sitzung oder schalte die Kopie aus. Was genau über die Verknüpfung geht, steht in [was die Verknüpfung sendet](../advanced/what-the-link-sends/).

## Wie lange sie hält

Eine Verknüpfung verfällt nach {{fact link.idleDays}} Tagen ohne Verbindung, und jede Verbindung erneuert sie. Ein Computer, den du jede Woche benutzt, bleibt verknüpft. Einer, den du für eine ganze Jahreszeit liegen lässt, will wieder neu gescannt werden.

## Eine Verknüpfung aufheben

Beide Seiten können sie beenden.

- Öffne auf dem Computer das Kontomenü und wähle **{{label connectPage.unlink}}**. Solange das Telefon verbunden ist, bietet ein Feld an, ihn auch vom Telefon zu entfernen; andernfalls entfernt das Telefon den Browser, wenn seine Verknüpfung verfällt, oder du entfernst ihn dort selbst. Die Seite löscht in jedem Fall ihre Schlüssel und ihre Kopie.
- Öffne auf dem Telefon **{{label remoteLink.title}}**, wähle das Gerät und **{{label remoteLink.remove}}**. Die Seite löscht ihre Kopie, wenn sie das Telefon das nächste Mal erreicht oder wenn die Verknüpfung verfällt.

Auf deinem Telefon wird dadurch nichts gelöscht.

Ein entfernter Computer wandert zu **{{label remoteLink.removedTitle}}** am Ende der Liste, mit dem, was er geändert hat. Sein Name bleibt bis zu {{fact link.removedKeepDays}} Tage stehen, außer du tippst auf **{{label remoteLink.removedClear}}**. Löschungen, Importe und Exporte, die er gemacht hat, bleiben ebenfalls {{fact link.removedKeepDays}} Tage erhalten.

## Wenn es sich nicht verknüpfen lässt

Siehe [wenn die Verknüpfung nicht zustande kommt](../when-the-link-does-not-form/).
