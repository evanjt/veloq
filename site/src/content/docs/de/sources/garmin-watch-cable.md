---
title: Eine Garmin-Uhr am Kabel
description: Aktivitäten direkt von einer Garmin-Uhr lesen, die an ein Android-Telefon angeschlossen ist, was jede Meldung bedeutet und was es nicht kann.
sidebar:
  order: 4
translatedFrom: fb3b09860c309c4b0d2b4db0814d61ab3181f45d
claims:
  - says: Watch import is an experimental feature, off until turned on, and Android only.
    proof: src/features/settings/lib/experimentalFeatures.ts#EXPERIMENTAL_FEATURES
  - says: Veloq reads the watch and never writes to it.
    proof: src/features/settings/components/WatchImportPage.tsx
  - says: The watch screen says one line for each state of the watch, and offers the action that state allows.
    proof: src/features/settings/lib/watchImportLines.ts#watchImportAction
  - says: A watch that stays getting ready past the limit gets a line that says how to reseat it.
    proof: src/features/settings/lib/watchImportLines.ts#PREPARING_SLOW_MS
  - says: A read keeps going with Veloq closed or the screen left, and Cancel stops it after the file in hand.
    proof: modules/veloq-usb-watch/android/src/main/java/com/veloq/usbwatch/WatchReadService.kt
  - says: With the feature off, a listed watch posts one offer in the notification panel, and the phone's device list is the only thing read.
    proof: src/features/settings/lib/notifications/watchCableNotice.ts
  - says: The watch mark in the title bar shows while the feature is on, outside demo, on Android, with a watch on the cable.
    proof: src/shared/ui/WatchCableHeaderItem.tsx
  - says: The watch screen lists the files the library lacks, and counts those it probably holds already.
    proof: src/features/settings/lib/watchImport.ts#splitWatchAnswers
---

Eine Garmin-Uhr kann ihre Aktivitätsdateien über das Ladekabel an das Telefon geben. Veloq liest sie, behält die, die deiner Bibliothek fehlen, und das, ohne dass die Uhr vorher irgendwohin synchronisiert. Praktisch für den Lauf, der Garmin Connect nie erreicht hat, und für eine Reise ohne Empfang.

## Was du brauchst

- ein Android-Telefon und das Kabel, das zur Uhr gehört, mit einem Adapter, falls das Telefon einen anderen Anschluss hat
- eine Garmin-Uhr im USB-Modus **Telefon** oder **MTP**, nicht als Massenspeicher
- die Funktion an: Öffne **{{label experimental.title}}** in der Gruppe **{{label about.developer}}** der Einstellungen und schalte **{{label experimental.usbWatch.title}}** ein

Ganz ohne Konto hat der erste Bildschirm eine Zeile, **{{label login.startWatch}}**, die die Aktivitäten der Uhr per Kabel holt. {{label login.watchBrings}}

Es ist eine Vorschau, also bleibt es aus, bis du es einschaltest. Ist es aus und eine Garmin-Uhr steckt, bietet der Benachrichtigungsbereich es einmal an, und ein Tippen schaltet es ein und öffnet den Uhr-Bildschirm. Dieses Angebot liest nur die Liste der am Telefon angeschlossenen Geräte und sonst nichts.

## Die Uhr lesen

Schließe die Uhr an. Solange sie am Kabel hängt, erscheint ein Uhr-Symbol in der Titelleiste, und es öffnet den Uhr-Bildschirm mit dem Titel **{{label watchImport.title}}**.

{{walk watch-import}}

Speichere beim ersten Mal die Aktivität auf der Uhr und lass sie zuerst synchronisieren, dann tippe auf **{{label watchImport.action.connect}}**. Android fragt, ob Veloq das Gerät nutzen darf. Veloq liest dann die Dateiliste der Uhr, legt die beiseite, die die Bibliothek schon hat, und zeigt den Rest unter **{{label watchImport.listTitle}}**. Wähle einige aus oder nimm alle, und Veloq kopiert sie herüber und importiert sie wie jede andere Datei.

Eine Uhr kann bis zu {{fact watch.gettingReadySeconds}} Sekunden brauchen, bis sie bereit ist. Gib ihr also eine Minute, bevor du herumprobierst.

Ein Lesevorgang läuft weiter, wenn du den Bildschirm verlässt oder Veloq schließt. Bereits kopierte Dateien bleiben erhalten, ein halb gezogenes Kabel kostet dich also die Datei in Arbeit und sonst nichts. **{{label watchImport.action.cancel}}** hält nach der aktuellen Datei an.

## Was jede Meldung bedeutet

| Der Bildschirm sagt | Was es bedeutet | Was zu tun ist |
|---|---|---|
| {{label watchImport.line.absent}} | Am Kabel hängt nichts, was das Telefon erkennt. | Prüfe, ob das Kabel Daten überträgt und nicht nur lädt. |
| {{label watchImport.line.preparing}} | Die Uhr öffnet sich gerade für das Telefon. | Warten. |
| {{label watchImport.line.preparingSlow}} | Sie hat nicht rechtzeitig geantwortet. | Tu, was dort steht: Kabel neu einstecken und den USB-Modus der Uhr prüfen. |
| {{label watchImport.line.needsTap}} | Android hat Veloq noch nicht hineingelassen. | Tippe auf {{label watchImport.action.connect}} und bestätige. |
| {{label watchImport.line.busy}} | Die Uhr nutzt ihren eigenen Speicher, etwa um eine Aktivität zu speichern. | Warten, dann erneut versuchen. |
| {{label watchImport.line.ready}} | Alles ist bereit. | Tippe auf {{label watchImport.action.read}}. |
| {{label watchImport.line.finished}} | Die gewünschten Dateien sind herüberkopiert. | Abziehen oder noch einmal lesen. |
| {{label watchImport.line.stalled}} | Die Uhr ist mitten im Lesen verstummt. | Kabel neu einstecken und es noch einmal versuchen. |
| {{label watchImport.line.unsupported}} | Veloq konnte mit dieser Uhr nicht sprechen. | Stelle ihren USB-Modus auf Telefon oder MTP. |
| {{label watchImport.line.off}} | Zwei Fehler hintereinander, deshalb hat sich die Funktion selbst ausgeschaltet. | Tippe auf {{label watchImport.action.turnOn}}, wenn du es wieder versuchen willst. |

## Sicherheit

Veloq liest nur von deiner Uhr. Es schreibt nichts darauf und löscht nichts davon.

Jede USB-Verbindung zu einer Uhr kann sie trotzdem neu starten oder eine laufende Aufzeichnung beenden, egal was am anderen Ende hängt. Speichere die Aktivität und synchronisiere die Uhr, bevor du sie anschließt.

## Was es nicht kann

- Es funktioniert nicht auf dem iPhone.
- Es erreicht keine Uhr, die sich dem Telefon als Laufwerk zeigt. Stelle die Uhr stattdessen auf Telefon- oder MTP-Modus.
- Es liest Aktivitäten. Schlaf und Herzfrequenzvariabilität können die Uhr schon verlassen haben, also kommen sie von deinem Garmin-Schlüssel oder einer anderen Quelle, nicht vom Kabel.

Eine Aktivität, die die Uhr hält, steht in ihrer Liste **{{label activity.places.title}}** als **{{label activity.places.watch.name}}**, in [Innerhalb einer Aktivität](../../activities-and-the-map/inside-an-activity/). Die anderen Garmin-Wege stehen unter [Garmin](../garmin/).
