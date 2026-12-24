---
title: Wessen Zahl es ist
description: Wann ein Wert von intervals.icu stammt und wann Veloq ihn auf deinem Telefon berechnet hat, und was du ohne intervals.icu nicht bekommst.
sidebar:
  order: 3
translatedFrom: 4a477b00ba9f695121a535293cfe95cf668e8061
claims:
  - says: Veloq works out no load, intensity, normalised power, efficiency or decoupling for an activity, and clears any an earlier version worked out.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/fitness_series.rs#clear_worked_out_figures
  - says: Veloq counts an activity's time in zones only against the zones and threshold a source gave.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/ride_metrics.rs#settle_zone_times
  - says: A library with no intervals.icu has its curves worked out by Veloq on the phone.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/curves_local.rs
  - says: Fitness, fatigue and form are the days intervals.icu served, and Veloq adds nothing to them.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness.rs#wellness_days
---

Trainingszahlen sind nur so gut wie ihre Quelle, deshalb folgt Veloq einer einzigen Regel, und sie erklärt das meiste von dem, was du im Tab {{label navigation.fitness}} siehst.

## Die Regel

Belastung, Intensität, Fitness, Ermüdung und Form kommen von intervals.icu, oder sie bleiben leer. Veloq rechnet sie nicht auf dem Telefon aus. Eine Aktivität, die intervals.icu nicht hat, hat keine Belastung, und Veloq zeigt dafür keinen Wert statt einer Null.

{{walk tab-fitness}}

| Deine Bibliothek | Belastung und Intensität | Fitness, Ermüdung und Form | Zeit in Zonen | Kurven |
| --- | --- | --- | --- | --- |
| Nur intervals.icu | die von intervals.icu | die von intervals.icu | die von intervals.icu | die von intervals.icu |
| intervals.icu und andere Quellen | die von intervals.icu, wo es die Aktivität hat, sonst keine | die von intervals.icu | die von intervals.icu, wo es die Aktivität hat, sonst die von Veloq | die von intervals.icu, mit den Bestwerten der anderen Aktivitäten darübergelegt |
| Ohne intervals.icu | keine | keine | die von Veloq, gegen die Zonen, die du oder eine Quelle festgelegt hat | die von Veloq, auf dem Telefon |

Hat intervals.icu eine Aktivität, gelten immer seine Werte für diese Aktivität. Veloq widerspricht ihm nie.

Veloq zählt die Zeit in jeder Zone nur dann selbst, wenn eine Quelle die Zonen geliefert hat, und bei Leistung auch die FTP. Ohne sie zeigt eine Aktivität keine Zonenzeiten.

## Was du ohne intervals.icu nicht bekommst

Veloq rechnet nicht alles aus, was intervals.icu ausrechnet. Ohne intervals.icu in deiner Bibliothek fehlt Folgendes, und die App lässt es weg, statt zu raten:

- Belastung, Intensität, normalisierte Leistung, Effizienz und Entkopplung einer Aktivität
- Fitness, Ermüdung, Form und Anstieg
- die Kurve der steigungsbereinigten Pace und der steigungsbereinigte Kanal bei einem Lauf
- W'-Bilanz, TRIMP, Strain, Herzfrequenz-Erholung und Wetter
- jedes Leistungsmodell, kritische Leistung und W′ eingeschlossen
- ein Schlaf-Score von Apple Health oder Health Connect, da keines davon einen liefert
- Muskelkater, Müdigkeit, Stress, Stimmung und Motivation

Nichts davon hindert dich, den Tab zu nutzen. Summen, Kalender, Kurven, Bestleistungen und Wellness sind weiterhin da.

## Wo es technisch wird

[Wie die Zeit in Zonen gezählt wird](../advanced/how-a-ride-is-scored/) und [Welcher Wert gewinnt](../../sources/advanced/which-figure-wins/) liefern die Rechnung und die Reihenfolge der Quellen.
