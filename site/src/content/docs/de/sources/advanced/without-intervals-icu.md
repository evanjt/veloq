---
title: Was ohne intervals.icu funktioniert
description: Was jede Art der Anmeldung kann und was ein intervals.icu-Konto braucht.
sidebar:
  order: 3
translatedFrom: 062380e143bee7311faf881a1c2b60d69dbbc629
claims:
  - says: Each way of signing in is one of intervals.icu with OAuth, intervals.icu with an API key, a Garmin key, imported files alone, or the demo.
    proof: src/shared/app/source/index.ts#SOURCES
  - says: Only the intervals.icu sign-ins have pages of their own to send you to.
    proof: src/shared/app/source/index.ts#links
  - says: A push token is registered only with an OAuth sign-in, since the server proves the athlete with an OAuth token alone.
    proof: src/shared/app/source/index.ts#remotePush
  - says: The phone announces an activity that arrives without your action where a source delivers activities in the background, which is an intervals.icu push or a Garmin pull.
    proof: src/shared/app/source/index.ts#localNotify
  - says: An OAuth grant carries scopes, so writing needs a write scope it may lack.
    proof: src/shared/app/source/index.ts#scoped
  - says: A new recording stays on the device when no credential that can upload is held, when the grant has no write permission, or when you turned automatic upload off.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/recording_destination.rs#FfiKeptReason
  - says: Soreness, fatigue, stress, mood and motivation come from intervals.icu alone, and fitness, fatigue, form and eFTP come from intervals.icu alone, blank without it.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness_resolve.rs#PRECEDENCE
  - says: A library of imported files has no account, no credential and no connector.
    proof: src/shared/app/source/index.ts#files
---

Du brauchst kein intervals.icu-Konto, um Veloq zu nutzen. Die Bibliothek liegt auf dem Telefon, und ein Garmin-Schlüssel, Aktivitätsdateien, Aktivitäten, die du aufzeichnest, und der Gesundheitsspeicher des Telefons können sie jeweils füllen. Was sich ohne Konto ändert, ist das, was das Konto für dich getan hat.

## Was jeder Weg hinein kann

| | Öffnet eigene Seiten | Push-Benachrichtigungen | Aktivitäten werden beim Eintreffen gemeldet | Schreiben braucht einen Scope |
|---|---|---|---|---|
| {{label settings.authOAuth}} | {{fact sources.oauth.sitePages}} | {{fact sources.oauth.remotePush}} | {{fact sources.oauth.localNotify}} | {{fact sources.oauth.scoped}} |
| {{label settings.authApiKey}} | {{fact sources.apiKey.sitePages}} | {{fact sources.apiKey.remotePush}} | {{fact sources.apiKey.localNotify}} | {{fact sources.apiKey.scoped}} |
| {{label settings.authGarmin}} | {{fact sources.garmin.sitePages}} | {{fact sources.garmin.remotePush}} | {{fact sources.garmin.localNotify}} | {{fact sources.garmin.scoped}} |
| {{label filesSource.authLabel}} | {{fact sources.files.sitePages}} | {{fact sources.files.remotePush}} | {{fact sources.files.localNotify}} | {{fact sources.files.scoped}} |
| {{label settings.authDemo}} | {{fact sources.demo.sitePages}} | {{fact sources.demo.remotePush}} | {{fact sources.demo.localNotify}} | {{fact sources.demo.scoped}} |

Die Tabelle wird beim Bauen dieser Seite aus dem Code gelesen.

Jede Quelle, die du hast, ist eine Zeile auf der Kontoseite. Ein Garmin-Schlüssel allein sieht so aus, die anderen Wege hinein stehen noch zum Hinzufügen bereit:

{{gallery sources-list added-source}}

## Garmin und intervals.icu zusammen

Beide können gleichzeitig verbunden sein, vom ersten Bildschirm aus mit **{{label login.startBoth}}** oder später über den Garmin-Connector. Der Garmin-Schlüssel wird neben die intervals.icu-Anmeldung gestellt und ersetzt sie nie. Aus welcher Quelle jede Art von Wert der Reihe nach geholt wird, steht unter [Welcher Wert gewinnt](../which-figure-wins/).

Sind beide verbunden, ist der intervals.icu-Push der Alarm, und der Garmin-Abruf füllt Aktivitäten nach, die noch nicht angekommen sind. Der erste Bildschirm listet, was jeder Start bringt.

## Was das bedeutet

- **Seiten.** Nur die beiden intervals.icu-Anmeldungen haben eine eigene Website, auf die du geschickt werden kannst. Ein Garmin-Schlüssel, Dateien und die Demo haben keine.
- **Push.** Push-Benachrichtigungen brauchen eine OAuth-Anmeldung, denn der Server weist dich allein mit einem OAuth-Token aus. Ein API-Schlüssel kann keinen registrieren.
- **Aktivitäten gemeldet.** Wo eine Quelle Aktivitäten im Hintergrund liefert, meldet das Telefon selbst eine neue. Das ist ein intervals.icu-Push, den eine OAuth-Anmeldung hat und ein API-Schlüssel nicht, oder ein Garmin-Abruf. Ein Token braucht es dafür nicht.
- **Schreiben.** Eine OAuth-Anmeldung trägt Scopes, eine Aktivität hochzuladen braucht also einen Schreib-Scope, den du vielleicht nicht erteilt hast.

## Aufzeichnen ohne Konto

Eine Aktivität, die du aufzeichnest, wird auf dem Telefon gespeichert, womit auch immer du angemeldet bist. Zu intervals.icu geht sie nur, wenn es eine Anmeldung gibt, die hochladen kann, die Freigabe das Schreiben erlaubt und der automatische Upload eingeschaltet ist. Sonst bleibt sie auf dem Gerät. Wie Uploads erneut versucht werden, steht unter [Wie die Synchronisierung funktioniert](../how-sync-works/).

## Werte

Ohne intervals.icu sind Belastung, Fitness, Ermüdung, Form, Anstiegsrate und eFTP leer. Siehe [Welcher Wert gewinnt](../which-figure-wins/). Die fünf Selbsteinschätzungen (Muskelkater, Ermüdung, Stress, Stimmung und Motivation) haben keine andere Quelle, ein Tag zeigt also keine davon. [Wessen Zahl es ist](../../../fitness/whose-number-it-is/) listet, was eine Bibliothek ohne intervals.icu trotzdem zeigt.

## Was gleich bleibt

Routen und Abschnitte, die Karte und die Diagramme werden auf dem Telefon aus den Aktivitäten in der Bibliothek berechnet, sie hängen also nicht davon ab, woher die Aktivitäten kamen.
