---
title: Das Erkennungslabor
description: Wie ein Computer Einstellungen für Abschnitte und Routengruppierung an einem Fahrgebiet ausprobiert, bevor eine davon behalten wird.
sidebar:
  order: 2
translatedFrom: cc5f4882069cb01673fab747db34195b7ff04537
claims:
  - says: The lab offers the section settings or the route grouping, and the address holds the mode, the riding area and each value under trial.
    proof: web/connect/detectionLab.ts#labMode
  - says: The phone is asked for the riding areas, ranked by visits, and the first is chosen unless the address names another.
    proof: web/connect/detectionLab.ts#labArea
  - says: The lab is offered only when the phone lists every method it asks.
    proof: web/connect/detectionLab.ts#labListed
  - says: A section run is one slot on the phone, shared with its own preview screen, so a release while a run is in flight cancels it and starts another, and an answer about a superseded run changes nothing.
    proof: web/connect/detectionLab.ts
  - says: A value the engine would refuse is the held one.
    proof: web/connect/detectionLab.ts#trialOf
  - says: The before and after lists and the pairing of their sections come from the engine, and the page compares nothing.
    proof: web/connect/detectionLab.ts
  - says: Leaving the lab with values tried drops them, and keeping them asks first, because it analyses the whole library again.
    proof: web/connect/pages/DetectionLab.tsx
  - says: Detection is held while the phone finishes other work, and the lab says so and lifts by itself.
    proof: web/connect/pages/DetectionLab.tsx
---

Im Labor siehst du, was eine Erkennungseinstellung bewirken würde, bevor sie es tut. Eine Einstellung wirklich zu ändern heißt, dass das Telefon die ganze Bibliothek neu analysiert. Das Labor lässt dieselbe Erkennung auf einem Fahrgebiet laufen und zeichnet das Ergebnis neben das, was du jetzt hast.

{{walk connect-detection-lab}}

## Was es zeigt

**{{label connectPage.detectionLab.mode}}** wählt, was ausprobiert wird: die Abschnittseinstellungen oder **{{label connectPage.detectionLab.modeGrouping}}**. **{{label connectPage.detectionLab.area}}** listet die Orte auf, an denen du am meisten fährst, jeden mit Name und Besuchen, und der erste ist gewählt, bis du einen anderen aussuchst. **{{label connectPage.detectionLab.values}}** sind Schieberegler über den Bereichen, in denen die Engine gelaufen ist, und sie beginnen bei den Werten, die das Telefon jetzt hat.

Im Abschnittsmodus zeichnet die Karte die Abschnitte, die das Telefon jetzt hat, und was die neuen Werte ändern würden. Die Legende nennt die drei Dinge, die du an den Farben ablesen kannst: **{{label connectPage.detectionLab.legendRidden}}**, **{{label connectPage.detectionLab.legendMerged}}** und **{{label connectPage.detectionLab.legendDropped}}**. **{{label connectPage.detectionLab.changes}}** listet jeden Abschnitt und was sich an ihm ändert, oder sagt **{{label connectPage.detectionLab.noChanges}}**

Im Gruppierungsmodus zählt die Seite die Routen: **{{label connectPage.detectionLab.groupingNowThen}}**.

## Wie ein Versuch läuft

Wenn du einen Schieberegler loslässt, startet auf dem Telefon ein Lauf, und die Seite zeigt seinen Fortschritt. Das Telefon hat einen Platz für einen Abschnittslauf, und seine eigene Vorschau nutzt denselben. Lässt du also einen Regler los, während ein Lauf geht, wird dieser Lauf abgebrochen und ein neuer gestartet, und eine Antwort, die für den früheren Lauf eintrifft, wird verworfen, sodass die Karte nie eine Mischung aus zwei Läufen zeichnet.

Wenn das Telefon gerade eine eigene Vorschau berechnet, sagt das Labor **{{label connectPage.detectionLab.busy}}** Hält es die Erkennung zurück, während andere Arbeit fertig wird, sagt es **{{label connectPage.detectionLab.held}}**, und eine Vorschau, die nicht fertig wurde, nennt die Zeit, ab der sie wieder laufen kann.

Das Labor vergleicht selbst nichts. Die Engine baut die Liste davor und die Liste danach und sagt, welcher Abschnitt zu welchem gehört, sodass Labor und die eigene Vorschau des Telefons übereinstimmen.

Ein Wert, den du eintippst und den die Engine ablehnen würde, wird nicht ausprobiert; das Labor behält den, den das Telefon hält.

## Behalten oder verlassen

**{{label settings.previewKeep}}** übernimmt die Werte auf dem Telefon, nach einer Bestätigung, die sagt, was es kostet: **{{label settings.previewKeepWarning}}** Bei der Gruppierung sagt sie **{{label settings.groupingKeepWarning}}** **{{label settings.previewDiscard}}** verwirft sie. Wenn du die Seite mit ausprobierten Werten verlässt, wird vorher gefragt, und die Werte werden nicht behalten.

Was die Werte bedeuten und was jeder mit den Abschnitten macht, steht unter [Feinabstimmung](../../../routes-and-sections/advanced/tuning/). Derselbe Versuch läuft auf dem Telefon unter Einstellungen, in der Vorschau der Abschnitte.
