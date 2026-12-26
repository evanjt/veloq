---
title: Hvis tal det er
description: Hvornår et tal er intervals.icu's, og hvornår Veloq har regnet det ud på din telefon, og hvad du ikke får uden intervals.icu.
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

Træningstal er kun så gode som deres kilde, så Veloq holder sig til én regel, og den forklarer det meste af det, du ser på fanen {{label navigation.fitness}}.

## Reglen

Belastning, intensitet, fitness, træthed og form kommer fra intervals.icu, eller også er de blanke. Veloq regner dem ikke ud på telefonen. En aktivitet, som intervals.icu ikke har, har ingen belastning, og Veloq viser intet tal for den frem for et nul.

{{walk tab-fitness}}

| Dit bibliotek | Belastning og intensitet | Fitness, træthed og form | Tid i zoner | Kurver |
| --- | --- | --- | --- | --- |
| Kun intervals.icu | intervals.icu's | intervals.icu's | intervals.icu's | intervals.icu's |
| intervals.icu og andre kilder | intervals.icu's, hvor den har aktiviteten, ingen for resten | intervals.icu's | intervals.icu's, hvor den har aktiviteten, Veloqs for resten | intervals.icu's, med de andre aktiviteters bedste lagt oven på |
| Ingen intervals.icu | ingen | ingen | Veloqs, mod de zoner, du eller en kilde har sat | Veloqs, på telefonen |

Hvis intervals.icu har en aktivitet, vinder dens tal for den aktivitet altid. Veloq overstyrer den aldrig.

Veloq tæller kun selv tiden i hver zone, hvor en kilde har givet zonerne og, for effekt, FTP. Uden dem viser en aktivitet ingen zonetider.

## Hvad du ikke får uden intervals.icu

Veloq regner ikke alt ud, som intervals.icu gør. Uden intervals.icu i dit bibliotek mangler disse ting, og appen udelader dem frem for at gætte:

- belastning, intensitet, normaliseret effekt, effektivitet og afkobling for en aktivitet
- fitness, træthed, form og rampehastighed
- kurven for tempo justeret efter stigning og kanalen for justeret tempo på et løb
- W'-balance, TRIMP, strain, pulsrestitution og vejr
- alle effektmodeller, kritisk effekt og W′ inklusive
- en søvnscore fra Apple Health eller Health Connect, da ingen af dem giver en
- ømhed, træthed, stress, humør og motivation

Intet af det forhindrer dig i at bruge fanen. Totaler, kalenderen, kurver, bedste indsatser og velvære er der stadig.

## Hvor det bliver teknisk

[Sådan tælles tid i zoner](../advanced/how-a-ride-is-scored/) og [Hvilket tal vinder](../../sources/advanced/which-figure-wins/) giver regnestykket og rækkefølgen af kilder.
