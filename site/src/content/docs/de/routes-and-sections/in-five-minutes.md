---
title: Routen und Abschnitte in fünf Minuten
description: Was Routen und Abschnitte sind, wo sie in der App stehen und die zwei Dinge, die du zuerst tun solltest.
sidebar:
  order: 2
translatedFrom: 47d53dadff5eb30927239508013bf2c08ddb8f59
claims:
  - says: A route needs at least the minimum length, and its length must be close to the others in its group.
    proof: modules/veloqrs/rust/tracematch/src/grouping.rs#min_route_distance
  - says: A section needs at least the minimum number of visits, a shorter stretch needs more of them, and a large library needs one more.
    proof: modules/veloqrs/rust/tracematch/src/sections/unified.rs#required_visits_for_length
  - says: Detection runs on the phone, and settings let you switch route matching off.
    proof: src/i18n/locales/en-GB.json#routeMatchingOff
  - says: The Climb control on Sections offers one measure at a time, total climb or average grade, and choosing the other clears the band set.
    proof: src/features/routes/components/NarrowingPanel.tsx
  - says: A section's total climb is the figure its row prints, the loss of a descent, the gain of a climb, and none under the least the row prints.
    proof: modules/veloqrs/rust/veloqrs/src/sections/mod.rs#shown_elevation
  - says: A route's climb is the climb of its representative activity, and a route whose activity is under a kilometre has no climb per kilometre.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/routes_screen.rs
  - says: A section or route with no figure for the measure chosen is left out while a band of that measure is set.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/routes_screen.rs
  - says: Sections and routes share one narrowing panel, opened from the filters button on each list.
    proof: src/features/routes/components/NarrowingPanel.tsx
  - says: With the panel shut, each set filter is a chip that removes only itself, and clear all appears once two are set.
    proof: src/features/routes/components/CatalogueListHeader.tsx
  - says: Within keeps the sections and routes within 5, 10, 25 or 50 km of you, and asks for your location first.
    proof: src/features/routes/lib/routesScreenQuery.ts#WITHIN_KM_STEPS
---

Öffne in den Einstellungen **{{label settings.routesAndSections}}**, um zu sehen, was Veloq gefunden hat. Alles auf dieser Seite stammt aus Aktivitäten, die du schon synchronisiert hast.

{{walk settings-routes-and-sections}}

## Routen

Eine Route ist eine Gruppe von Aktivitäten, die denselben Weg genommen haben. Zwei Aktivitäten gehören zur selben Route, wenn sie sich zu mindestens {{fact matching.minMatchPercent}} Prozent überlappen, sich in der Länge um höchstens {{fact matching.lengthDifferencePercent}} Prozent unterscheiden und jede mindestens {{fact matching.minRouteMetres}} Meter lang ist. Die Richtung spielt keine Rolle. Die Sonntagsrunde im Uhrzeigersinn und in die andere Richtung zurück ist eine Route.

Die Schaltfläche **{{label narrow.climb}}** grenzt die Liste nach Anstieg ein, jeweils nach einem Maß. **{{label narrow.climbTotal}}** behält die Routen, deren repräsentative Aktivität innerhalb des Bereichs geklettert ist, in Metern oder bei imperialen Einheiten in Fuß. **{{label narrow.climbPerKm}}** behält die Routen, bei denen der Anstieg geteilt durch die Länge dieser Aktivität in den Bereich fällt, in Metern pro Kilometer oder bei imperialen Einheiten in Fuß pro Meile. Eine Aktivität unter einem Kilometer hat keinen Wert pro Kilometer, daher fällt ihre Route heraus, solange dieser Bereich gesetzt ist. Eine Route ohne Anstieg fällt immer heraus, wenn ein Anstiegsbereich gesetzt ist. Wählst du das andere Maß, wird der bisher gesetzte Bereich gelöscht.

Tippe auf **{{label routes.filters}}**, um das Eingrenzungsfenster zu öffnen. Die Schaltflächen **Innerhalb** von fünf bis fünfzig Kilometern behalten die Routen innerhalb der gewählten Entfernung von deinem Standort. Sie brauchen deinen Standort, und solange du ihn nicht erlaubst, fragt das Fenster danach. **{{label narrow.usualTime}}** behält die Routen, die du üblicherweise in einem Zeitbereich fährst. **{{label narrow.months}}** behält die Routen, die du in den gewählten Monaten fährst, in beliebiger Kombination der zwölf. **{{label narrow.length}}** behält Routen in einem Längenbereich. Anstieg, Länge, übliche Zeit und Monate öffnen sich jeweils einzeln.

Bei geschlossenem Fenster erscheint jeder gesetzte Filter als Chip über der Liste. Tippe auf das Kreuz eines Chips, um nur diesen Filter zu entfernen. **{{label narrow.clearAll}}** entfernt alle, sobald zwei oder mehr gesetzt sind.

{{walk insights-routes}}

## Abschnitte

Ein Abschnitt ist ein Stück Straße, das mehrere deiner Aktivitäten teilen. Veloq braucht mehrere Durchfahrten eines Stücks, bevor es daraus einen Abschnitt macht. Je kürzer das Stück, desto mehr Durchfahrten braucht es, von {{fact sections.visitTiers.visits4}} bei einem langen bis {{fact sections.visitTiers.visits1}} bei einem kurzen, und eine Bibliothek mit mehr als {{fact sections.visitTiers.libraryOver}} Aktivitäten braucht {{fact sections.visitTiers.libraryExtra}} mehr. Die Tabelle steht unter [wie Abschnitte gefunden werden](../advanced/how-sections-are-found/).

Jeder Abschnitt behält eine echte Spur: die Linie, die eine deiner eigenen Aktivitäten genommen hat. Sie ist nie ein Durchschnitt mehrerer Aktivitäten.

Die Schaltfläche **{{label narrow.climb}}** grenzt die Liste nach Anstieg ein, jeweils nach einem Maß. **{{label narrow.climbTotal}}** nutzt den Wert, den jede Zeile ausgibt: den Anstieg bei einem Abschnitt, der ansteigt, das Gefälle bei einem, der abfällt, und den größeren der beiden bei einem, der keines von beiden tut. Er steht in Metern oder bei imperialen Einheiten in Fuß. **{{label narrow.climbGrade}}** nutzt die durchschnittliche Steigung des Abschnitts in Prozent, mit Vorzeichen, ein Gefälle hat also eine negative Steigung. Ein Abschnitt ohne Wert für das gewählte Maß fällt heraus, solange ein Bereich dafür gesetzt ist, und wählst du das andere Maß, wird der bisher gesetzte Bereich gelöscht. Ob metrische oder imperiale Einheiten gelten, richtet sich nach der Einstellung unter [Anzeige, Einheiten und Sprache](../../activities-and-the-map/display-units-and-language/).

Tippe auf **{{label routes.filters}}**, um dasselbe Eingrenzungsfenster zu öffnen, das auch die Routenliste nutzt. Die Schaltflächen **Innerhalb** von fünf bis fünfzig Kilometern behalten die Abschnitte innerhalb der gewählten Entfernung von deinem Standort und brauchen deinen Standort. **{{label narrow.faster}}** und **{{label narrow.slower}}** behalten die Abschnitte, bei denen sich die letzten 3 Durchfahrten um mehr als die eigene Streuung des Abschnitts in diese Richtung bewegt haben, sobald er sechs Durchfahrten hat. Nur eines von beiden lässt sich setzen. Der Hinweis darunter lautet: {{label narrow.trendNote}}. **{{label narrow.kindAll}}**, **{{label narrow.kindClimbs}}** und **{{label narrow.kindDescents}}** behalten alle Abschnitte, nur die ansteigenden oder nur die abfallenden. **{{label narrow.lastDone}}** behält die Abschnitte, die du in den letzten 7, 30, 90 oder 365 Tagen gefahren bist. Anstieg, Länge und zuletzt gefahren öffnen sich jeweils einzeln.

Bei geschlossenem Fenster erscheint jeder gesetzte Filter als Chip über der Liste. Tippe auf das Kreuz eines Chips, um nur diesen Filter zu entfernen. **{{label narrow.clearAll}}** entfernt alle, sobald zwei oder mehr gesetzt sind.

{{walk insights-sections}}

## Zwei Dinge, die du zuerst tun solltest

1. Öffne einen Abschnitt, den du oft fährst, und sieh dir seine besten Versuche an. So siehst du am schnellsten, wofür die Seite da ist.
2. Gib ihm einen Namen, den du wiedererkennst. „Umbenennen“ steht auf der Seite des Abschnitts.

## Wenn es falsch aussieht

Ein Abschnitt, der zu lang oder zu kurz ist oder einen Parkplatz verschluckt hat, lässt sich von Hand korrigieren. Siehe [einen Abschnitt korrigieren](../fixing-a-section/). Sieht die ganze Karte falsch aus, sind die Einstellungen der richtige Ausgangspunkt, und [Feinabstimmung](../advanced/tuning/) sagt, was jede davon bewirkt.

Schaltest du den Routenabgleich in den Einstellungen aus, gruppiert Veloq keine Aktivitäten mehr. Was es schon gefunden hat, bleibt, wo es ist.
