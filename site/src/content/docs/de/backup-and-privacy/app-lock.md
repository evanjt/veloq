---
title: App-Sperre
description: Was die App-Sperre aufhält, was sie offen lässt und wie du sie einschaltest.
sidebar:
  order: 10
translatedFrom: 5d68c35dbb147de0a785473d1eacc38f271d8732
claims:
  - says: App lock asks the phone's own unlock, and Veloq keeps no passcode of its own.
    proof: src/shared/app/deviceAuthentication.ts#appUnlock
  - says: Turning the lock on or off, or choosing a longer time away, asks for the unlock first, and a refusal changes nothing.
    proof: src/features/settings/components/AppLockSection.tsx#AppLockSection
  - says: The lock is a cover over the screens. The library file is plain SQLite and is not encrypted by the app.
    proof: modules/veloqrs/rust/veloqrs/Cargo.toml
  - says: The recorder is never covered, so a recording can be paused and saved while Veloq is locked.
    proof: src/shared/app/appLock.ts#lockCovers
  - says: A linked computer or browser can read while Veloq is locked, and cannot write until it is unlocked.
    proof: src/shared/app/appLock.ts#isFrontUnlocked
  - says: On Android 12 and older the lock blocks screenshots of Veloq while it is on.
    proof: modules/veloq-app-lock/android/src/main/java/com/veloq/applock/PictureRule.kt#pictureRule
  - says: With no screen lock set, the library and the recovery key are open to anyone holding the phone.
    proof: src/features/settings/hooks/useScreenLock.ts#useScreenLock
  - says: The storage note and the recovery key screen say whether the phone has a screen lock, and say nothing when the lock cannot be read.
    proof: src/features/settings/components/StorageStatsPanel.tsx#DeviceLockLine
---

Die App-Sperre verlangt dein Gesicht, deinen Fingerabdruck oder den Code des Telefons, wenn du Veloq öffnest. Sie ist aus, bis du sie einschaltest, und nichts in Veloq drängt dich dazu.

## Einschalten

Öffne **{{label settings.title}}**, dann **{{label appLock.settings.title}}** unter **{{label settings.groupKeeps}}**. Schalte **{{label appLock.settings.switch}}** ein.

{{walk settings-app-lock}}

Zuerst bestätigt das Telefon, dass du es bist. Beim Ausschalten oder wenn du eine längere Abwesenheit wählst, fragt es noch einmal. Wenn du ablehnst, ändert sich nichts. Ein Telefon ohne Bildschirmsperre kann sie nicht nutzen: Lege zuerst einen Code, eine PIN oder ein Muster fest.

Wähle, wie lange Veloq im Hintergrund bleiben darf, bevor es wieder fragt: jedes Mal, wenn du zurückkommst, oder nach 1, 5 oder 15 Minuten. Standard ist 1 Minute. Wenn du die App schließt, fragt sie immer.

## Was sie aufhält

Wer dein entsperrtes Telefon in der Hand hält, kann Veloq nicht durchstöbern. Die Bildschirme sind verdeckt, und Veloqs Bild im App-Umschalter ebenso.

## Was sie nicht aufhält

- **Die Dateien.** Sie verdeckt Bildschirme. Sie verschlüsselt die Bibliothek auf dem Telefon nicht.
- **Die Aufzeichnung.** Der Rekorder wird nie verdeckt. Du kannst eine Aktivität pausieren, beenden und speichern, ohne zu entsperren. Sensor- und Speichereinstellungen warten trotzdem.
- **Widgets und Benachrichtigungen.** Sie zeigen, was du für sie festgelegt hast.
- **Verknüpfte Computer und Browser.** Sie können weiter lesen. Sie können nichts ändern, bis du Veloq entsperrst.
- **Screenshots unter Android 12 und älter.** Solange die Sperre an ist, kann das Telefon keine von Veloq machen. Neuere Android-Versionen sind nicht betroffen.

## Die Sperre des Telefons und die Bibliothek

Veloq verschlüsselt die Bibliotheksdatei nicht. Die Bildschirmsperre deines Telefons hält sie von jedem fern, der das Telefon in die Hand nimmt. Die Notiz unter der Speicherleiste in **{{label settings.storage}}** sagt dir, in welchem Fall du bist.

Ohne Bildschirmsperre kann jeder, der das Telefon hält, Veloq öffnen und die Bibliothek lesen. Er kann auch den Wiederherstellungsschlüssel anzeigen, wofür nichts abgefragt wird. Lege einen Code, eine PIN oder ein Muster fest, um das zu verhindern.

Die Sperre hält diese nicht auf:

- **Ein gerootetes Telefon** oder Software mit demselben Zugriff wie Veloq.
- **Software, die als Veloq läuft.** Sie kann lesen, was Veloq lesen kann.
- **Spezialausrüstung**, eingesetzt an einem Telefon, das seit dem letzten Neustart entsperrt wurde.

## Die eigene Sperre des iPhones

Ein neueres iPhone kann auch für jede App Face ID verlangen, vom Home-Bildschirm aus. Diese Sperre ist unabhängig von dieser hier. Sie hält außerdem den Inhalt der App aus Benachrichtigungsvorschauen heraus, wie Apples Anleitung zum [Sperren oder Ausblenden einer App](https://support.apple.com/guide/iphone/lock-or-hide-an-app-iph00f208d05/ios) beschreibt. Veloqs Sperre berührt Benachrichtigungen nicht.
