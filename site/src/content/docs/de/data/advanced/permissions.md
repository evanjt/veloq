---
title: Berechtigungen
description: Jede Berechtigung, die Veloq beim Telefon erfragt, wann es fragt und was ohne sie funktioniert.
sidebar:
  order: 4
translatedFrom: cb12437316414079ad3f8146a965fc3b4d644c1f
claims:
  - says: Veloq installs on iOS and Android versions from a floor set in the build.
    proof: app.json#deploymentTarget
  - says: The iPhone prompts say why each permission is asked, and the camera, local network, Face ID and Bluetooth reasons are the app's own words.
    proof: src/plugins/nativeStrings.js#INFO_PLIST_STRINGS
  - says: The Android build declares location, a location foreground service, network state, notifications, vibration and Health Connect reads, and blocks audio recording, drawing over other apps and the old storage permissions.
    proof: app.json#blockedPermissions
  - says: Calendar writing and activity writing on intervals.icu are asked together, on the Keep my plan in step switch's own tap, and sign-in asks for read access only.
    proof: src/features/settings/components/PlanExchangeGroup.tsx
  - says: Android 12 and later scan for Bluetooth sensors with no location grant, and the older Bluetooth permissions stop at Android 11.
    proof: src/plugins/with-android-bluetooth.js#configureManifest
  - says: The Always location prompt is asked once, on iPhone only, after an activity started from a quick-start surface is running.
    proof: src/features/recording/hooks/useAlwaysLocationPrompt.ts#useAlwaysLocationPrompt
  - says: An Android recording is a foreground service on the foreground grant alone, with no background location.
    proof: src/features/recording/hooks/useAlwaysLocationPrompt.ts
  - says: Health Connect reads are the twelve permissions the manifest declares.
    proof: src/plugins/with-android-health-connect.js
  - says: The Apple Health entitlement is read only.
    proof: src/plugins/with-ios-health.js
  - says: The camera scans the QR code of a Nextcloud app password and a link code.
    proof: src/features/settings/components/LinkedDevices.tsx#QrScanner
  - says: Face ID, Touch ID, a fingerprint or the phone's PIN is asked before the recovery key is shown, and to open Veloq when App lock is on.
    proof: src/shared/app/deviceAuthentication.ts
---

Veloq fragt nach einer Berechtigung in dem Moment, in dem eine Funktion sie braucht, und nicht beim Start. Ohne die, die du ablehnst, läuft es trotzdem, außer wo die Tabelle sagt, was dann nicht geht.

Veloq läuft auf dem iPhone ab {{fact os.iosMin}} und auf Android ab {{fact os.androidMin}}.

| Berechtigung | iPhone | Android | Gefragt, wenn |
|---|---|---|---|
| Standort | Beim Verwenden der App. „Immer“ wird einmal gefragt, für den Start über Siri, das Kontrollzentrum oder ein Widget | Beim Verwenden der App | Du eine Aufzeichnung startest oder auf einer Karte nach deiner Position fragst |
| Bluetooth | Ja | Suchen und Verbinden | Du einen Sensor koppelst |
| Kamera | Ja | Ja | Du ein Nextcloud-App-Passwort scannst oder den Code eines Computers, den du verknüpfst |
| Mitteilungen | Ja | Ja | Du Mitteilungen einschaltest |
| Health | Apple Health, nur lesend | Health Connect, nur lesend | Du es als Quelle hinzufügst |
| Lokales Netzwerk | Ja | Wird nicht gefragt | Ein Computer in deinem Netzwerk dein Telefon zum Verknüpfen findet |
| Face ID, Fingerabdruck oder PIN | Face ID oder Touch ID, sonst der Code | Fingerabdruck oder PIN | Du den Wiederherstellungsschlüssel zeigst oder Veloq bei eingeschalteter App-Sperre öffnest. Auf einem Telefon ohne Sperre wird nichts gefragt |

Ein neueres iPhone kann außerdem für jede App auf dem Home-Bildschirm Face ID verlangen. Das ist die eigene Sperre des Telefons und von der [App-Sperre](../../../backup-and-privacy/app-lock/) von Veloq getrennt.

## intervals.icu

Das ist eine Berechtigung für dein intervals.icu-Konto, nicht für das Telefon. Die Anmeldung mit OAuth bittet um Lesezugriff auf Aktivitäten, Wellness, den Kalender und die Einstellungen und um nichts weiter.

| Berechtigung | Wann gefragt | Wofür sie ist |
|---|---|---|
| Aktivitäten schreiben | Bei deiner ersten Aufzeichnung oder beim Schalter unten | Eine Aufzeichnung hochladen und Zuordnungen senden |
| Kalender schreiben | Beim Einschalten von **{{label planExchange.switch}}** | Deine eigenen Planeinträge und Änderungen senden |

Beide werden zusammen auf einer Seite gefragt, durch das Tippen auf den Schalter. Lehnst du Kalender schreiben ab, bleibt der Schalter aus. Lehnst du Aktivitäten schreiben ab, gehen die Einträge hinaus, und Zuordnungen bleiben in Veloq. Ein persönlicher API-Schlüssel hat beide schon und zeigt keine Seite. Siehe [Pläne austauschen](../../../sources/exchanging-plans/).

## Standort

Die Aufzeichnung nutzt ihn, um deine Spur zu zeichnen, und Karten nutzen ihn, um zu zeigen, wo du bist. Auf dem iPhone ist **Immer** optional und wird einmal gefragt, nachdem eine Aktivität läuft, die du über eine Schnellstart-Fläche gestartet hast. Lehnst du ab, wird jede in der App gestartete Aktivität weiterhin mit der Freigabe „Beim Verwenden“ aufgezeichnet.

Android hat in Veloq keinen Standort im Hintergrund. Eine Aufzeichnung ist ein Vordergrunddienst, der eine Mitteilung zeigt, solange die Aktivität läuft, und er läuft allein mit der Vordergrund-Freigabe.

## Bluetooth

Veloq verbindet sich mit Herzfrequenz-, Leistungs- und Trittfrequenzsensoren. Ab Android 12 braucht das Suchen keine Standortfreigabe. Auf Android 11 und früher nutzt Veloq die älteren Bluetooth-Berechtigungen, die es nur für diese Versionen deklariert, und es gelten die eigenen Regeln von Android dafür. Ein Telefon ohne Bluetooth-Hardware kann Veloq trotzdem ausführen, und der Sensorbildschirm sagt das.

## Kamera

Für zwei Codes: den QR-Code eines Nextcloud-App-Passworts, wenn du ein WebDAV-Backup einrichtest, und den Code eines Computers, wenn du einen verknüpfst. Sie nimmt keinen Ton auf.

## Health

Auf dem iPhone liest Veloq Trainings aus Apple Health, mit Routen, Herzfrequenz, Leistung, Trittfrequenz, Geschwindigkeit und Distanz, und mit eingeschaltetem Wellness Ruhepuls, Herzfrequenzvariabilität, Schlaf, Gewicht und Schritte. Auf Android liefert Health Connect dasselbe über die Leseberechtigungen, die Veloq deklariert: Training und seine Routen, Herzfrequenz, Leistung, Geschwindigkeit, Distanz, Höhengewinn, Ruhepuls, Herzfrequenzvariabilität, Schlaf, Gewicht und den älteren Verlauf. Veloq bittet darum, aus beiden zu lesen, und deklariert kein Schreiben.

## Was Veloq von Android nicht haben will

Veloq blockiert die Berechtigungen zum Aufnehmen von Ton, zum Zeichnen über anderen Apps und zum Lesen und Schreiben des gemeinsamen Speichers. Mit der eigenen Dateiauswahl des Telefons kann Veloq eine Datei lesen, die du aussuchst.

## Lokales Netzwerk und der Wiederherstellungsschlüssel

Ein Computer im selben Netzwerk findet dein Telefon über das lokale Netzwerk, und iOS fragt dich vorher. Der Wiederherstellungsschlüssel wird angezeigt, nachdem die eigene Sperre deines Telefons bestätigt hat, dass du es bist, sofern eine Sperre eingerichtet ist.
