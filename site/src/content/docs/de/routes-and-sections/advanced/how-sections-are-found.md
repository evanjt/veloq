---
title: Wie Abschnitte gefunden werden
description: Die Regel der Erkennung dafür, was ein Abschnitt ist, Schritt für Schritt.
sidebar:
  order: 1
translatedFrom: 0e6a3e2c783c5ddaffd388bc22fc1d7248612969
claims:
  - says: A section is a maximal corridor stretch of near-constant traffic composition.
    proof: modules/veloqrs/rust/tracematch/src/sections/unified.rs
  - says: Tracks are rasterised into a coverage grid of cells about 100 metres across, recording which tracks pass through each cell and how many times.
    proof: modules/veloqrs/rust/tracematch/src/sections/unified.rs
  - says: A boundary between two stretches survives only where the diverging branch is itself a section.
    proof: modules/veloqrs/rust/tracematch/src/sections/unified.rs
  - says: A section's line is the medoid activity's own points, never an average.
    proof: modules/veloqrs/rust/tracematch/src/sections/mod.rs#FrequentSection
  - says: A fork must carry 15 percent of the traffic by default to split a stretch.
    proof: modules/veloqrs/rust/tracematch/src/sections/mod.rs#default_divergence_threshold
  - says: Detection is run over one pool of all sports by default, and the sport is derived from the traversals afterwards.
    proof: modules/veloqrs/rust/tracematch/src/sections/mod.rs#pool_sports
  - says: The visit floor depends on length, from two visits for 800 metres and over to six under 200 metres, with one more when the library holds over 200 activities.
    proof: modules/veloqrs/rust/tracematch/src/sections/unified.rs#required_visits_for_length
  - says: A line that moves more than 10 metres sideways is redrawn only after three activities in a row draw it there.
    proof: modules/veloqrs/rust/tracematch/src/sections/identity.rs#RECUT_SIDEWAYS_M
---

Eine Regel legt fest, was ein Abschnitt ist: **ein maximales Korridorstück mit nahezu gleichbleibender Verkehrszusammensetzung.** Der Rest dieser Seite ist dieser Satz, auseinandergenommen.

{{diagram stretch-becomes-section}}

## 1. Belege

Jede Spur wird über ein Raster aus Zellen von etwa {{fact sections.cellMetres}} Metern Breite gelegt. Für jede Zelle hält die Erkennung fest, welche Spuren sie durchqueren und ob jede sie einmal, zweimal oder dreimal und öfter durchquert. Die Zählung berücksichtigt die Höhe, damit die Schenkel einer Serpentine sie nicht aufblähen.

## 2. Aufteilung nach Verkehr

Benachbarte Zellen werden verbunden, wenn dieselben Spuren sie durchqueren, plus oder minus eine Spur wegen GPS-Wackeln, und diese Spuren sie gleich oft durchqueren. Zwei Zellen nebeneinander auf einer breiten Straße werden verbunden. Eine Gabelung teilt das Stück. Das tut auch ein Wechsel darin, wie oft die Straße genutzt wird: Der Stiel eines Lollipops wird zweimal befahren und seine Schleife einmal, und Stiel und Schleife sind verschiedene Stücke.

Die Teilungsempfindlichkeit ist der Anteil am Verkehr, den ein Ast tragen muss, damit er als Gabelung zählt. Der Standard ist {{fact sections.divergencePercent}} Prozent.

## 3. Nur sichtbare Grenzen bleiben

Ein Schnitt zwischen zwei Stücken bleibt nur dort, wo der Ast selbst ein Abschnitt ist. Ein Schnitt, den auf der Karte niemand sehen könnte, würde einen Abschnitt ohne Grund beenden, auf den du zeigen könntest. Wendepunkte, Schleifenmünder und Stellen, an denen viele Aktivitäten starten oder enden, sind die Ausnahmen, denn jede ist ein sichtbarer Grund zu enden. Die Seite des Abschnitts nennt für jedes Ende den Grund, den sie behalten hat, wie [Einen Abschnitt lesen](../../reading-a-section/) beschreibt.

Abschnitte überschneiden sich von der Konstruktion her nicht. Es wird hinterher keine Überlappung entfernt.

## 4. Rückhalt

Ein Stück wird ein Abschnitt, wenn genug Aktivitäten es abdecken, und die Zahl hängt von seiner Länge ab:

| Länge | Nötige Besuche |
|---|---|
| unter {{fact sections.visitTiers.edge1}} m | {{fact sections.visitTiers.visits1}} |
| {{fact sections.visitTiers.edge1}} bis {{fact sections.visitTiers.edge2}} m | {{fact sections.visitTiers.visits2}} |
| {{fact sections.visitTiers.edge2}} bis {{fact sections.visitTiers.edge3}} m | {{fact sections.visitTiers.visits3}} |
| {{fact sections.visitTiers.edge3}} m und mehr | {{fact sections.visitTiers.visits4}} |

Eine Bibliothek mit mehr als {{fact sections.visitTiers.libraryOver}} Aktivitäten braucht in jeder Zeile {{fact sections.visitTiers.libraryExtra}} Besuch mehr. Dazu gibt es eine Mindestlänge, standardmäßig {{fact sections.minLengthMetres}} Meter.

## 5. Geometrie

Das Stück jeder Aktivität wird auf eine Durchfahrt reduziert. Die Erkennung wählt das Medoid, die Aktivität, die allen anderen am nächsten liegt, und zeichnet den Abschnitt entlang der eigenen Punkte dieser Aktivität. Die anderen Durchfahrten werden an dieser Linie gemessen, für die Sicherheit und die Streuung des Abschnitts. Ein Abschnitt ist immer Strecke, die jemand gefahren ist. Er ist nie ein Durchschnitt und nie aus mehreren Aktivitäten zusammengesetzt.

## 6. Wenn sich eine Linie verschiebt

Eine neue Aktivität kann dazu führen, dass die Erkennung für einen Abschnitt eine etwas andere Linie bevorzugt. Eine Linie, die sich um bis zu {{fact sections.sidewaysWaitMetres}} Meter seitlich verschiebt und deren Enden sich um weniger als {{fact sections.endWaitMetres}} Meter verschieben, wird sofort neu gezeichnet. Eine Linie, die sich weiter seitlich verschiebt oder deren Ende sich weiter verschiebt, wartet, bis {{fact sections.changeConfirmations}} Aktivitäten in Folge sie dort zeichnen. Verlagert sich die Nutzung eines Abschnitts auf einen Weg daneben, folgt er ihr, aber zwei Wege wenige Meter auseinander können nicht abwechselnd gezeichnet werden. Gemeinsam synchronisierte Aktivitäten zählen jede für sich, eine auf einmal synchronisierte Bibliothek endet also auf derselben Linie wie eine, die Fahrt für Fahrt synchronisiert wurde.

## Ein Topf

Standardmäßig werden alle Sportarten zusammen erkannt, eine Straße, die Läuferinnen und Radfahrer teilen, trägt also die Durchfahrten beider. Die Sportart des Abschnitts wird nach dem Schnitt aus den Durchfahrten ermittelt.
