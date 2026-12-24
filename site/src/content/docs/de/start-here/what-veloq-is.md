---
title: Was Veloq ist
description: Was Veloq mit deinen Aktivitäten macht, was es behält und wo es das behält.
sidebar:
  order: 1
translatedFrom: e2fd32820cba1e6ac70bc6ffe2fe224abffdfe19
claims:
  - says: The library is one database file in the app's own storage, and no Veloq server holds training data.
    proof: src/shared/native/engine.ts
  - says: The only Veloq server pieces are a sign-in relay at auth.veloq.fit and push device tokens.
    proof: src/features/auth/constants.ts#OAUTH
  - says: Sections and routes are found on the phone from tracks already in the library.
    proof: modules/veloqrs/rust/tracematch/src/sections/mod.rs
  - says: The app runs on Android and iOS at or above the stated versions.
    proof: app.json
---

Veloq liest deine Aktivitäten und zeigt sie dir detaillierter, als der Ort es tut, von dem sie stammen. Es zeichnet sie auf eine Karte, zählt die Zeit in jeder Zone und bemerkt die Straßen und Anstiege, zu denen du immer wieder zurückkehrst. Belastung, Fitness, Ermüdung und Form kommen von intervals.icu, ohne ein intervals.icu-Konto werden sie also nicht angezeigt.

Es baut auf einer Idee auf: Die Zahlen gehören dir, und sie liegen auf deinem Telefon.

## Was es behält

Alles landet in einer **Bibliothek**, einer Datenbankdatei im eigenen Speicher der App. Aktivitäten, Wellness, Abschnitte, Einstellungen und die darauf berechneten Summen liegen alle darin. Es gibt kein Veloq-Konto und keinen Veloq-Server, der dein Training hält. Zwei kleine Teile werden gehostet: das Relay, das eine Anmeldung bei intervals.icu abschließt (es hält das Geheimnis der App, nicht deine Daten), und die Push-Tokens, mit denen Benachrichtigungen dein Telefon finden.

Abschnitte und Routen werden ebenfalls auf dem Telefon berechnet, aus Strecken, die du schon hast. Siehe [Routen und Abschnitte](../../routes-and-sections/).

## Woher die Aktivitäten kommen

Eine Bibliothek kann aus mehr als einer Quelle gefüllt werden, und keine davon ist Pflicht:

- **intervals.icu**, die reichhaltigste Quelle. Veloq steht in keiner Verbindung zu ihr. Sie bringt den geplanten Kalender, dein Profil und ihre eigenen Werte mit.
- **Ein Garmin-Schlüssel**, für Garmins Aktivitäten ohne intervals.icu-Konto.
- **Dateien**, die du importierst: FIT, GPX, TCX und Exporte ganzer Konten.
- **Health Connect** oder **Apple Health**, wo das Telefon sie anbietet.
- **Eine Aktivität aufzeichnen**, in Veloq selbst.

Die nächste Seite, [Wege hinein](../ways-in/), führt dich durch die Möglichkeiten.

## Was es braucht

Veloq läuft auf Android {{fact os.androidMin}} und neuer sowie auf iOS {{fact os.iosMin}} und neuer.

## Was du als Nächstes lesen kannst

Wenn du erst schauen willst, bevor du springst, probier [die Demo](../the-demo/). Wenn du weißt, was du willst, geh zu [Wege hinein](../ways-in/).
