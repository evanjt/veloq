---
title: Einen Abschnitt lesen
description: Was die Zeiten auf der Seite eines Abschnitts bedeuten und warum manche als Schätzung markiert sind.
sidebar:
  order: 3
translatedFrom: af4f7f3c366cedc5786e211acf7e4d74da480c32
claims:
  - says: Every pass is timed between two gates, one across the start of the section and one across the end.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/lap_timing.rs
  - says: A pass that stops short of a gate has the missing ground added at its own speed, and a long reach marks the time as estimated.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/lap_timing.rs#ESTIMATED_FROM_PROJECTED_M
  - says: The section page lists the quickest five efforts in each direction.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/progress.rs#BEST_EFFORTS
  - says: With six or more efforts the trend compares the median of the latest three with the median of the three before. With three to five it compares the latest with the first.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/progress.rs#improvement_signal
  - says: The trend on the page reads the efforts in the chosen range and names the month of the oldest one it compared.
    proof: src/features/routes/lib/sectionProgress.ts
  - says: The section's trend on Insights counts only efforts within a number of days of the latest.
    proof: modules/veloqrs/rust/veloqrs/src/stats/trend.rs#TREND_REACH_DAYS
  - says: A pass that is further from a gate than the matcher's slack has no time and is never ranked.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/lap_timing.rs
  - says: The page says why an end stops where it does from the reason the last detect kept nearest that end, and draws no line for an end with none.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/ledger_details.rs#end_reasons
---

Die Seite eines Abschnitts listet der Reihe nach jedes Mal auf, wenn du ihn überquert hast.

## Wie eine Zeit gemessen wird

Veloq zieht am Anfang des Abschnitts eine Linie quer über die Straße und eine weitere am Ende. Deine Zeit ist die, die du zwischen den beiden gebraucht hast. Es spielt keine Rolle, wo dein Gerät gerade einen Punkt aufgezeichnet hat, denn die Überquerung wird zwischen den beiden Punkten beiderseits der Linie errechnet. <!-- figure: a count of the fixes either side of a crossing, not a constant -->

Hast du die Aufzeichnung ein paar Meter zu spät gestartet oder ein paar Meter zu früh beendet, ergänzt Veloq die fehlende Strecke mit der Geschwindigkeit, die du an diesem Ende hattest. Musste es {{fact sections.estimatedFromMetres}} Meter oder mehr ergänzen, wird die Zeit in der Liste der Durchfahrten mit **{{label sections.estimated}}** markiert. Weniger liegt im Rauschen einer Überquerung, die Zeit bleibt also schlicht.

{{gallery section-lap-list estimated-lap}}

Eine Aktivität, die nie nah genug an ein Tor kam, hat keine Zeit. Sie zählt weiter als Besuch, wird aber nicht gereiht.

## Wo er beginnt und endet

Beginnen oder enden viele deiner Aktivitäten an einem Ende des Abschnitts, sagt die Seite das: wie viele der Aktivitäten auf diesem Stück dort beginnen oder enden und wie viele weiterfahren, mit dem Abschnitt dahinter einen Tipp entfernt. Ein Abschnitt endet an so einem Ort nur, solange genug vom Verkehr weiterläuft, eine längere Linie kann also folgen, sobald mehr davon es tut. [Wie Abschnitte gefunden werden](../advanced/how-sections-are-found/) erklärt die Regel. Ein Ende ohne gespeicherten Grund zeigt keine Zeile, ebenso ein Abschnitt, den du benannt, angeheftet oder von Hand gezeichnet hast, bis ein späteres Erkennen einen behalten hat.

## Beste Versuche

Die Seite listet die schnellsten {{fact sections.bestEfforts}} Versuche je Richtung. Einen Abschnitt in die andere Richtung zu fahren, ist eine eigene Liste, denn bergauf und bergab sind nicht derselbe Hügel.

{{walk section-best-efforts}}

## Der Trend

Der Trend sagt, wie die letzten Versuche im Vergleich zu denen davor stehen. Bei sechs oder mehr Versuchen stellt er den Median der letzten drei dem Median der drei davor gegenüber. Bei drei bis fünf stellt er die letzte der ersten gegenüber. Bei weniger als drei sagt er nichts, denn zwei Punkte sind kein Trend. <!-- figure: the sentence counts efforts, not a constant -->

Die Seite liest die Versuche im Bereich, den du gewählt hast, und der Satz nennt den Monat des ältesten Versuchs, der verglichen wurde, etwa „zurück bis Dezember 2025“. Die Karte des Abschnitts bei Einblicke zählt genauso zurück, hört aber {{fact routes.trendReachDays}} Tage vor dem letzten Versuch auf, damit ein Abschnitt, der vor Jahren oft und in diesem Monat einmal gefahren wurde, nicht aufgrund dieser Jahre schneller genannt wird.

## Kleine Neuzeichnungen

Hin und wieder zeichnet der Detektor die Linie eines Abschnitts neu, und der Boden bewegt sich kaum. Der Verlauf listet nicht jede davon. Er faltet eine Reihe davon in eine gedämpfte Zeile, die die Tage der Reihe nennt, die Neuzeichnungen zählt und sagt, dass der Boden derselbe ist. Er erzählt nur die Neuzeichnungen, die den Boden oder ein Ende bewegt haben.

## Konfidenz

Jeder Abschnitt trägt einen Konfidenzwert, der sich daraus ergibt, wie viele andere Aktivitäten auf seiner Linie liegen und wie genau. Mehr Aktivitäten auf der Linie, die näher an ihr liegen, erhöhen den Wert.
