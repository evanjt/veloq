---
title: Wege hinein
description: Alle Wege, deine Aktivitäten in Veloq zu bekommen, und was jeder davon bringt.
sidebar:
  order: 2
translatedFrom: fb7bf0d474c955f6b7dcf59472edf68f25cf8281
claims:
  - says: The first screen offers the demo, recording on the phone, intervals.icu, a Garmin key, starting without an account and, on a phone with one, the health store, and under "Other ways in" a restore, connecting both, importing from a computer, signing up and an API key.
    proof: src/features/auth/screens/LoginScreen.tsx
  - says: Setting up both signs in with intervals.icu first and then opens a sheet for the Garmin key, which can be skipped, and the key is added beside the intervals.icu sign-in.
    proof: src/features/auth/components/GarminSetupHost.tsx
  - says: Starting without an account opens a library filled from files, and wipes nothing already on the phone.
    proof: src/shared/app/AuthStore.ts#enterFilesMode
  - says: An API key is checked with intervals.icu before it is kept.
    proof: src/features/auth/hooks/useApiKeyLogin.ts
  - says: Signing in with intervals.icu asks for read access to activities, wellness, the calendar and settings, and asks for write access to activities when the first recording wants to upload.
    proof: src/features/auth/constants.ts
  - says: Signing in to an account over a library with the same identity adopts it, and signing out keeps the library on the phone.
    proof: src/features/auth/lib/accountChange.ts
  - says: Import takes FIT, GPX and TCX files, each also gzipped, and skips files already in the library.
    proof: modules/veloqrs/rust/veloq-import/src/walk.rs
  - says: Inside a folder or an archive, import opens zip, 7z and tar archives and gzip, bzip2, xz and Zstandard files, nested in each other, and knows each by its first bytes when its name is wrong.
    proof: modules/veloqrs/rust/veloq-import/src/walk.rs#READABLE
  - says: One pick takes files and archives together, and the picker, a file shared or opened into the app, and Connect all offer what the import reads from the same table.
    proof: src/shared/native/readable.ts
---

Der erste Bildschirm führt mit **{{label login.tryDemo}}**, einer Beispielbibliothek, die nichts behält, und bietet dann mehrere Türen. Sie führen alle an denselben Ort, in eine Bibliothek auf deinem Telefon, und unterscheiden sich darin, was sie auf dem neuesten Stand hält. Du kannst später weitere Quellen hinzufügen, die erste Wahl ist also keine Ehe fürs Leben.

## Die Starts

**{{label login.startRecord}}** öffnet eine leere Bibliothek auf dem Aufzeichnungsbildschirm. Es braucht kein Konto und behält jede Aufzeichnung auf dem Telefon.

**{{label login.loginWithIntervals}}** ist der Start mit dem größten Umfang. Neue Aktivitäten kommen von selbst an, mit deinen Wellness-Werten, dem geplanten Kalender und den eigenen Zahlen von intervals.icu. Veloq bittet um Lesezugriff auf deine Aktivitäten, Wellness, den Kalender und die Einstellungen und bittet nur dann noch einmal um Schreibzugriff, wenn die erste Aufzeichnung hochgeladen werden soll. Der Code-Austausch läuft über `auth.veloq.fit`, ein kleines Relay, das das Geheimnis der App aufbewahrt und keine Daten von dir. Es braucht ein Netz. Noch kein Konto? **{{label login.createAccount}}** öffnet die Anmeldeseite von intervals.icu.

**{{label login.startWithoutAccount}}** ist der Start, bei dem du dich nirgends anmelden musst. Er öffnet eine leere Bibliothek und bringt dich zum Dateiimport, damit du hereinholen kannst, was du schon hast. Von da an funktioniert alles auf deinem Telefon: Abschnitte, Routen, Fitness, Backups und Aufzeichnen. Dafür fällt weg, dass neue Aktivitäten automatisch ankommen, denn nichts speist die Bibliothek.

**{{label login.startGarmin}}** öffnet ein Sheet, das dich zur Schlüsselseite von Garmin führt und dann den Schlüssel annimmt, den du einfügst. Es braucht kein intervals.icu-Konto: Garmin schickt deine Aktivitäten und Wellness, und Veloq sucht nach neuen, wenn du die App öffnest.

Unter jeder Schaltfläche steht, was dieser Start bringt und wann er benachrichtigt, damit du mit dem Kompromiss vor Augen wählen kannst. Veloq hat kein eigenes Konto: Du kannst jede Quelle später hinzufügen oder entfernen, und deine Bibliothek bleibt.

Der Start mit dem Gesundheitsspeicher wird auf einem Telefon angezeigt, das einen hat. Er öffnet die Bibliothek und fragt dann nach dem Zugriff auf diesen Speicher.

## Garmin und intervals.icu zusammen

**{{label login.startBoth}}** meldet dich bei intervals.icu an und öffnet dann das Sheet für den Garmin-Schlüssel. Der Schlüssel kommt neben die intervals.icu-Anmeldung und ersetzt sie nie, die Push-Benachrichtigungen und der Kalender von intervals.icu bleiben also an. **{{label login.garminSheetSkip}}** lässt Garmin für später, und der Garmin-Anschluss unter Quellen fügt Garmin hinzu, wann immer du willst.

| Daten | intervals.icu | Garmin-Schlüssel | Beides |
| --- | --- | --- | --- |
| Aktivitäten | {{label login.compareKindActivities}} | {{label login.compareKindActivities}} | {{label login.compareKindActivities}} |
| Wellness | {{label login.compareKindWellness}} | {{label login.compareKindWellness}} | {{label login.compareKindWellness}} |
| Kalender | {{label login.compareKindCalendar}} | keiner | {{label login.compareKindCalendar}} |
| Benachrichtigungen | {{label login.compareNotifyPush}} | {{label login.compareNotifyOnOpen}} | {{label login.compareNotifyPush}} |

## Dateien hereinholen

„Ohne Konto starten“ landet bei **{{label importCollection.title}}**, das du auch aus den Einstellungen erreichst, unter **{{label settings.groupKeeps}}**.

{{walk settings-import}}

Es nimmt FIT-, GPX- und TCX-Dateien, jeweils auch mit gzip gepackt, und Archive davon, alles in einer Auswahl, oder einen ganzen Ordner. In einem Ordner oder Archiv öffnet es zip-, 7z- und tar-Archive sowie gzip-, bzip2-, xz- und Zstandard-Dateien, auch ineinander verschachtelt, und es richtet sich nach dem Inhalt einer Datei, wenn ihr Name falsch liegt. Dateien, die schon in der Bibliothek sind, werden übersprungen. Veloq liest auch Exporte ganzer Konten. Eine Datei, die du mit Veloq teilst oder aus einer anderen App darin öffnest, geht denselben Weg, in welchem Archiv sie auch kommt.

## Von einem Computer

**{{label login.importFromComputer}}** unter **{{label login.otherWays}}** startet ebenfalls ohne Konto, öffnet aber **{{label remoteLink.title}}**: eine Möglichkeit, den Browser eines Computers mit dem Telefon zu verknüpfen und Aktivitäten hinüberzuschicken. Die Seite dazu steht unter [Connect](../../connect/).

{{walk settings-linked-devices}}

## Andere Wege, sich anzumelden

Unter **{{label login.otherWays}}** stehen die Wiederherstellung und der Schlüssel, neben **{{label login.startBoth}}**, dem Computerimport und **{{label login.createAccount}}**:

{{walk sign-in-other-ways}}

- **{{label backup.restoreFromBackup}}** holt eine Bibliothek aus einem Veloq-Backup zurück. Siehe [Backup und Datenschutz](../../data/).
- **{{label login.useApiKey}}** meldet dich bei intervals.icu mit einem Schlüssel an, den du aus den Entwicklereinstellungen kopierst. Veloq prüft ihn bei intervals.icu, bevor es ihn behält. Es ist der Weg, wenn OAuth nicht funktioniert, mit einem Preis: keine Push-Benachrichtigungen.

Ein Telefon ohne Gesundheitsspeicher bekommt keinen Start über den Gesundheitsspeicher. Füge Health Connect oder Apple Health danach unter **{{label settings.account}}** hinzu.

## Du hast schon eine Bibliothek?

Wenn du dich abmeldest, bleibt deine Bibliothek auf dem Telefon, und wenn du dich wieder mit demselben Konto anmeldest, geht es dort weiter, wo du aufgehört hast.
