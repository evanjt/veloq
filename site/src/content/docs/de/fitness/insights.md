---
title: Der Tab Insights
description: Was die Karten auf Insights sind, warum genau diese und keine anderen, und was du tun kannst, wenn dich eine überrascht.
sidebar:
  order: 8
translatedFrom: b8543026bf4c6aeddef99db47ff3dad85b078965
claims:
  - says: Insights are chosen by rules in the app from your own library, with no model and no server.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/insights/rank.rs#rank
  - says: The Insights tab has an About insights button whose text changes with the sub-tab.
    proof: src/features/insights/lib/aboutCopy.ts
  - says: The total and the number per kind of card are capped.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/insights/rank.rs#MAX_TOTAL
  - says: A card for a fitness milestone compares the latest estimated FTP with a reading 30 to 112 days earlier, is dated by the day the reading cleared its threshold, and leaves after 28 days.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/derivations/pooled/trends.rs#INSIGHT_STEP_LIFE_DAYS
  - says: A route record needs three attempts.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/records.rs#MIN_ROUTE_RECORD_ATTEMPTS
  - says: Given enough readings, a heart rate variability card is always shown, including when the week shows no clear change.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness.rs#HRV_WORTHWHILE_SPREADS
  - says: Heart rate at a matched pace compares your most recent activities on a section with the ones before them, and needs a number of activities before it gives a direction.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/derivations.rs#EFFICIENCY_COMPARISON_MIN
  - says: The sheet for a section card shows its ranking terms.
    proof: src/features/insights/lib/aboutCopy.ts
---

**{{label insights.title}}** ist eine kurze Liste von Dingen, die du diese Woche über dein Training wissen solltest. Sie ist kein Feed. Es gibt wenige Karten, und jede sagt, was sie gesehen hat, und zeigt ihren Rechenweg.

{{walk tab-insights}}

Alles darauf wird nach festen Regeln auf deinem eigenen Telefon berechnet. Es gibt kein Modell, das dich errät, und keinen Server, der zusieht. Eine Regel greift oder sie greift nicht.

## Ganz oben

Der Kopf der Liste zeigt dein geplantes Workout für heute oder für morgen, wenn heute keines ansteht, und deine eigenen Planzeilen für den Tag. Unter dem Workout zählt er außerdem die Abschnittsrekorde, die du diese Woche aufgestellt hast. Deine Form und ihre Zone findest du auf der Seite Fitness und im Feed. Ein kleines Abzeichen **{{label insights.beta}}** in der Ecke steht noch am Tab, weil die Karten noch abgestimmt werden.

## Die Karten

Du siehst einige davon, je nachdem, was du gemacht hast:

- **Ein Abschnittsrekord:** eine neue Bestzeit auf einem Abschnitt, den du mindestens dreimal gefahren oder gelaufen bist. Die Zeile sagt, von wie vielen Versuchen sie die schnellste ist, und nennt Monat und Jahr der geschlagenen Bestzeit, wenn die vor mehr als einem Jahr aufgestellt wurde. Auch für einen Routenrekord braucht es drei Versuche.
- **Herzfrequenz bei gleichem Tempo:** ob sich auf einem Abschnitt, den du oft machst, deine Herzfrequenz für dieselbe Anstrengung verändert hat, verglichen werden deine letzten Aktivitäten dort mit denen davor. Die Karte sagt, welche Aktivitäten sie verglichen hat. Sie braucht eine ordentliche Reihe von Aktivitäten, bevor sie eine Richtung nennt, und sagt nichts, wenn die Veränderung klein ist.
- **Die Fitness ist seit deinem Rekord gestiegen:** ein Rekord, den du vor einer Weile aufgestellt hast, an einem Tag, an dem du weniger fit warst als heute.
- **Ein Fitness-Meilenstein:** deine geschätzte FTP oder deine kritische Geschwindigkeit hat sich genug verändert, um erwähnt zu werden, verglichen mit einem Wert von vor 30 bis 112 Tagen. Die Karte trägt das Datum des Tages, an dem der Wert seine Schwelle überschritt, und verschwindet nach 28 Tagen.
- **HRV:** wie diese Woche im Vergleich zur letzten steht. Sobald es in der Woche genug Messwerte gibt, gibt diese Karte immer eine Antwort, und „keine klare Veränderung“ ist eine faire.
- **Diese Woche gegen letzte:** wenn der Unterschied groß genug ist, um zu zählen.
- **Ein Abschnittstrend oder eine Routenkarte:** du wirst auf einer Strecke schneller oder langsamer, zu der du immer wieder zurückkehrst.
- **Ein Abschnitt hat sich geändert:** die Erkennung hat in den letzten zwei Wochen einen deiner Abschnitte neu geschnitten, geteilt, zusammengeführt, aufgelöst oder ersetzt, oder eine Route ist in einer anderen aufgegangen oder aufgelöst worden. Die Karte sagt, was sich bewegt hat und, wenn sie es weiß, warum, und öffnet diesen Eintrag im Verlauf. Winzige Neuschnitte und die erste Erkennung bleiben draußen.
- **Kraftbalance und Kraftfortschritt:** siehe [Kraft und die Muskelkarte](../strength-and-the-muscle-map/).

## Warum diese

Nicht jede Karte, die greift, wird gezeigt. Jede bekommt eine Wertung dafür, wie aktuell sie ist, wie viele Versuche hinter ihr stehen, ob sie eine Zahl, einen Ort und ein Datum nennt und ob sie dich mit dir selbst vergleicht. Die besten wenigen gewinnen, und keine einzelne Art füllt die Liste. Ein Tag, an dem es nichts zu sagen gibt, zeigt wenige Karten. Das ist Absicht.

Tippe auf eine Karte, um den Wert, seinen Verlauf und die Daten dahinter zu sehen. **{{label insights.howCalculated}}** zeigt die Methode, und eine Abschnittskarte zeigt außerdem ihre Rangkriterien, etwa **{{label insights.ranking.recency.label}}** und **{{label insights.ranking.improvement.label}}**. **{{label insights.aboutTitle}}** in der Kopfzeile erklärt den Tab, auf dem du gerade bist.

## Vier Untertabs

**{{label insights.title}}** teilt sich den Tab mit **{{label insights.strength}}** (sobald deine Bibliothek Krafttraining enthält), **{{label trainingScreen.routes}}** und **{{label trainingScreen.sections}}** (solange der Routenabgleich eingeschaltet ist).

[Wie Insights ausgewählt werden](../advanced/how-insights-are-chosen/) erklärt die Wertung.
