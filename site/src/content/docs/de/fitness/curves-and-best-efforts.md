---
title: Kurven und Bestleistungen
description: Die Leistungs- und Tempokurven auf der Seite „Leistung“ und der Bestleistungen-Bildschirm, der deine Rekorde auflistet.
sidebar:
  order: 6
translatedFrom: c9e55712c7fe8282b2dc43e43b6a3d018476c10e
claims:
  - says: The power curve is best power for each duration, and the pace curve is best time for each distance.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/curves_local.rs#POWER_DURATIONS
  - says: The FTP line on the power curve is the cycling FTP the Thresholds page shows, from intervals.icu's sport settings or a file, never an estimate.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/sport_settings.rs#cycling_ftp
  - says: The chart tells you when its curve was worked out on the phone.
    proof: src/features/stats/components/PowerCurveChart.tsx
  - says: The pace chart shows D' and R² beside the model intervals.icu serves.
    proof: src/features/stats/components/PaceCurveChart.tsx
  - says: The best efforts screen lists cycling, running and swimming records at set checkpoints.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/bests.rs#POWER_CHECKPOINTS_S
  - says: A best that is new since you last looked is marked.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/bests_seen.rs
  - says: A new best shines on its row, and a line under the period chips names the sports with something new.
    proof: src/features/fitness/screens/BestEffortsScreen.tsx
  - says: An activity's page lists the one year and all time bests it holds or held, and a best it gave up says when and why.
    proof: src/features/activity/lib/activityBests.ts
---

Die Seite {{label fitnessScreen.places.performance}} beantwortet „Was ist das Beste, das ich leisten kann?“, für jede Belastungsdauer auf einmal.

{{walk tab-fitness}}

## Die Kurve

Wähle eine Sportart und einen Zeitraum. Die **{{label stats.powerCurve}}** (Radfahren) zeichnet deine beste Leistung für jede Dauer, von wenigen Sekunden bis zu ein paar Stunden, unten entlang. Kurze Belastungen liegen links, lange rechts, daher haben ein guter Sprinter und ein guter Zeitfahrer unterschiedlich geformte Linien. Wechsle zu Watt pro Kilogramm, wenn Veloq dein Gewicht kennt.

Fürs Laufen gibt es auf dieselbe Weise eine **{{label stats.paceCurve}}**, mit der Distanz statt der Dauer, und fürs Schwimmen gibt es eine eigene. Tippe auf einen Punkt, um die Aktivität zu öffnen, die ihn gesetzt hat.

Zwei Dinge liegen auf der Kurve:

- Eine gestrichelte **FTP-Linie** mit der Beschriftung „FTP-Einstellung“. Sie liest die FTP aus deinen intervals.icu-Sporteinstellungen.
- Ein **Modell** mit kritischer Leistung (CP) und W' (D' fürs Laufen). Das sind die Modelle von intervals.icu, und sie erscheinen nur, wo intervals.icu die Kurve liefert. Veloq rechnet keine eigenen, eine auf deinem Telefon berechnete Kurve zeigt also deine Bestleistungen und kein Modell.

Das Diagramm sagt klar, wenn die Kurve auf deinem Telefon aus deinen eigenen Aktivitäten berechnet wurde.

Die **geschätzte FTP** (eFTP) ist der Wert, den intervals.icu geliefert hat, und bleibt ohne ihn leer.

Fürs Laufen tauscht ein Schalter **steigungsbereinigtes Tempo** die Kurve von intervals.icu ein. Veloq rechnet keine eigene, ohne intervals.icu gibt es also nichts anzuzeigen.

## Beste Leistungen

Tippe oben im Fitness-Tab auf die Trophäe, um **{{label bestEffortsScreen.title}}** zu öffnen.

{{walk fitness-best-efforts}}

Wähle einen Zeitraum (von einer Woche bis zur gesamten Zeit), und du bekommst für jede Sportart eine Karte:

- **Radfahren:** von 5 Sekunden bis 2 Stunden. <!-- figure: the checkpoints of the best efforts screen, a list not a constant -->
- **Laufen:** von 400 m bis zum Marathon, einschließlich der Meile und des Halbmarathons. <!-- figure: the checkpoints of the best efforts screen, a list not a constant -->
- **Schwimmen:** von 100 m bis 1500 m. <!-- figure: the checkpoints of the best efforts screen, a list not a constant -->

Beim Radfahren steht Watt vorn, beim Laufen und Schwimmen die Zeit. Eine Zeile öffnet die Aktivität, die sie gesetzt hat. Eine Sportart, die deine Bibliothek noch nie enthielt, bekommt keine Karte: Wer läuft, sieht nur das Laufen, und das Radfahren erscheint, sobald eine Radaktivität Leistungsdaten hat. Eine Bibliothek ohne eine davon zeigt stattdessen eine Zeile.

Eine Bestleistung, die seit deinem letzten Blick neu ist, wird markiert: Die Trophäe glänzt, der Zeitraum-Chip ist hervorgehoben, der Wert in ihrer Zeile glänzt golden, und das Datum nimmt die Rekordfarbe an. Ein Screenreader liest in dieser Zeile «{{label common.newBest}}». Eine Zeile unter den Chips lautet «{{label bestEffortsScreen.newSince_other}}» mit den Sportarten, die eine haben, oder «{{label bestEffortsScreen.nothingNew}}». Eine Bestleistung ist nur neu, wenn jetzt eine andere Aktivität sie hält, diese Aktivität höchstens eine Woche vor deinem letzten Besuch oder später begann und ihr Wert den bisher gesehenen übertrifft. Ältere Historie, die später aufs Telefon kommt, wird nicht markiert, und eine Bestleistung, die aus ihrem Fenster fällt, ein höher berechneter Wert oder ein Fenster, das sich leert, senkt den gesehenen Wert nicht.

Eine experimentelle Karte **{{label bestEffortsScreen.climbingBests}}** lässt sich unter den experimentellen Funktionen einschalten. Siehe [experimentelle Funktionen](../../data/advanced/experimental-features/).

## Auf der Aktivität

Eine Aktivität, die eine Bestleistung des Jahres oder aller Zeiten hält oder einmal hielt, listet sie auf ihrer ersten Seite unter **{{label activityDetail.bestHeld.title}}**. Jede Zeile nennt den Kontrollpunkt und den Wert und dann, ob die Aktivität sie noch hält. Eine Bestleistung, die sie abgegeben hat, nennt den Tag und den Grund: übertroffen, die Aktivität entfernt, ihre Datenquelle gewechselt oder die Bestleistung aus dem Jahr herausgealtert. Eine übertroffene Bestleistung nennt die Aktivität, die sie übernommen hat, und öffnet sie. Eine Bestleistung, die Veloq schon gehalten sah, als es sie zuerst sah, beansprucht keinen Starttag.

## Die Details

[Leistungs- und Tempokurven](../advanced/power-and-pace-curves/) erklärt die Anpassung, die Zeitfenster und die tägliche eFTP.
