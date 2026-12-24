---
title: Ein Backup auf dem Computer öffnen
description: Ein versiegeltes Backup oder einen verschlüsselten Export mit dem Wiederherstellungsschlüssel und ohne Telefon lesen, mit dem Befehl veloq-unseal.
draft: true
sidebar:
  order: 2
translatedFrom: 53e54d28e1d5098b1f66897a648e3f6cf76411be
claims:
  - says: veloq-unseal takes a backup folder, an encrypted export zip or one sealed file, and a folder to write to.
    proof: modules/veloqrs/rust/veloq-unseal/src/main.rs#USAGE
  - says: The recovery key is read from the VELOQ_RECOVERY_KEY variable, from a key file, or from a prompt, and never from the command line.
    proof: modules/veloqrs/rust/veloq-unseal/src/main.rs#read_key
  - says: It writes one FIT file for each activity, a record.json, an activity.json where there are recorded strength sessions and a wellness.json where the backup holds wellness rows.
    proof: modules/veloqrs/rust/veloq-unseal/src/carrier.rs#Report
  - says: The record has to sit beside the packs, because the recovery key's wrap is kept in it.
    proof: modules/veloqrs/rust/veloq-unseal/src/carrier.rs#NoRecord
  - says: An activity a pack holds only as the engine's own rows has no FIT file and is named at the end.
    proof: modules/veloqrs/rust/veloq-unseal/src/main.rs#rides_without_fit
  - says: The command exits 0 when nothing went wrong, 1 on a problem and 2 when it was used wrongly or no key was given.
    proof: modules/veloqrs/rust/veloq-unseal/src/main.rs#ExitCode
  - says: Each release lists the SHA-256 digest of every file it attaches in SHA256SUMS.
    proof: .github/workflows/release.yml#SHA256SUMS
---

Um ein versiegeltes Backup zu lesen, brauchst du weder Veloq noch ein Telefon. Du brauchst die Dateien und den Wiederherstellungsschlüssel. `veloq-unseal` ist ein kleiner Befehl, der sie öffnet und deine Aktivitäten als FIT-Dateien ausschreibt, die die meiste Trainingssoftware liest.

Er liest, was ein Ziel enthält. Hol also zuerst die Dateien auf den Computer: den Ordner **Veloq** eines WebDAV-Servers, den Ordner, in den Veloq geschrieben hat, oder einen verschlüsselten Export, den du unter **{{label backup.sectionExport}}** gemacht hast. Ein Backup auf Google Drive liegt in einem versteckten Ordner, den nur Veloq öffnen kann, mach dafür also stattdessen einen verschlüsselten Export. [Wie Backups versiegelt werden](../how-backups-are-sealed/) sagt, was jede Datei ist.

## Den Download prüfen

Jede Version listet in `SHA256SUMS` den SHA-256-Wert jeder Datei auf, die sie anhängt. Prüfe die Dateien, die du hast, im Ordner, in den du geladen hast, mit:

```text
sha256sum --ignore-missing -c SHA256SUMS
```

Eine Zeile, die auf `OK` endet, passt zu der Datei, mit der die Version gebaut wurde. `FAILED` heißt, dass die Datei nach der Veröffentlichung verändert oder beschädigt wurde. Lade sie dann neu herunter, bevor du ein Backup damit öffnest.

## Ausführen

```text
veloq-unseal [--key-file FILE] INPUT OUTPUT_DIR
```

`INPUT` ist ein Backup-Ordner, eine verschlüsselte Export-Zip-Datei oder eine versiegelte Datei, und `OUTPUT_DIR` wird angelegt, falls es fehlt. Der Wiederherstellungsschlüssel wird aus der Variablen `VELOQ_RECOVERY_KEY`, aus der Datei, die `--key-file` benennt, oder von einer Eingabeaufforderung gelesen. Von der Befehlszeile wird er nie genommen, denn dort würden ihn eine Prozessliste und der Shell-Verlauf aufbewahren. Leerzeichen, Bindestriche und Groß- und Kleinschreibung im Schlüssel spielen keine Rolle.

```text
export VELOQ_RECOVERY_KEY='ABCD EFGH IJKL MNOP QRST UVWX YZ'
veloq-unseal ~/Downloads/veloq-export-2026-12-18.sealed.zip ~/veloq-out
```

Der Schlüssel oben ist ein Platzhalter und öffnet nichts.

## Was herauskommt

- Eine Datei je Aktivität, so wie das Backup sie enthält: das Original unter seiner eigenen Endung (`.fit`, `.gpx`, `.tcx` oder `.health.json`). Eine Aktivität ohne Original bekommt eine FIT-Datei, die aus den gespeicherten Zeilen neu aufgebaut wird. Eine weitere Datei, die neben einem Original aufbewahrt wurde, kommt als `<activity key>-<n>.<extension>` heraus.
- `record.json`: deine Abschnittsnamen, Änderungen und Einstellungen, gelesen aus dem neuesten Datensatz im Ordner. Ein Ordner behält jeden Datensatz, deshalb nennt das Werkzeug den, den es gelesen hat, und wie viele ältere es übersprungen hat. Ein Datensatz unter einer anderen Schlüssel-ID desselben Wiederherstellungsschlüssels, wie ihn eine Wiederherstellung auf einem neuen Telefon hinterlässt, wird in einen eigenen Ordner geschrieben, der nach dieser Schlüssel-ID benannt ist.
- `activity.json`, wenn Krafteinheiten, die du aufgezeichnet hast, im Backup sind.
- `wellness.json`, wenn Wellness-Zeilen im Backup sind.

Eine Aktivität, die die Packs nur als die eigenen Zeilen von Veloq enthalten, hat weder ein Original noch eine FIT-Datei, also wird nichts Eigenes geschrieben, und der Befehl listet sie am Ende auf. Alles, was abgelehnt wurde, fehlt oder von der Liste der Monate widerlegt wird, wird als Problem ausgegeben, und der Befehl endet mit 1.

## Wenn er stehen bleibt

| Er sagt | Es heißt |
|---|---|
| No sealed record was found | Der Ordner enthält Packs, aber den Datensatz nicht. Der Datensatz trägt die Hülle des Schlüssels, er muss also daneben liegen |
| The recovery key does not open the sealed record | Der Schlüssel ist falsch oder gehört zu einer anderen Bibliothek. Ein Backup, das vor einer Änderung des Schlüssels entstanden ist, braucht den alten |
| Holds no sealed objects | Die Eingabe enthält keine versiegelten Dateien |

Die Exit-Codes sind 0 für einen sauberen Lauf, 1 für ein Problem und 2 für falsche Verwendung oder keinen Schlüssel.
