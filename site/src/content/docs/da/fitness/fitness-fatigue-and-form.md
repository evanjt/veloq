---
title: Sådan læser du fitness, træthed og form
description: Hvad de tre linjer i Fitness-diagrammet betyder, hvordan du læser formzonerne, og hvad kalenderen og ugekortet tilføjer.
sidebar:
  order: 4
translatedFrom: 9947ec04f6eb243dad02803acbd0443e3a782851
claims:
  - says: Fitness, fatigue and form are the days intervals.icu served, and Veloq adds nothing to them.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness.rs#wellness_days
  - says: A library without intervals.icu holds no fitness, fatigue or form, and an earlier version's are cleared.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/fitness_series.rs#clear_worked_out_figures
  - says: The days default to 42 for fitness and 7 for fatigue.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/zones.rs#DEFAULT_FITNESS_DAYS
  - says: Form is rounded fitness minus rounded fatigue, and the same four edges place absolute and percentage form in a zone.
    proof: modules/veloqrs/rust/veloqrs/src/form.rs#FORM_ZONE_BOUNDS
  - says: The Form setting follows the intervals.icu profile on Auto, and reads absolute when the library has no profile.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness.rs#reads_form_as_percent
  - says: A day picked on the grid under the period opens its activity, or a picker when it holds several.
    proof: src/app/sheets/day-activities.tsx
---

Diagrammet **{{label fitnessScreen.fitnessAndFatigue}}** er det første, du møder på siden {{label fitnessScreen.places.fitness}}, og det, de fleste åbner Veloq for.

{{walk tab-fitness}}

## De tre tal

- **Fitness** er din træningsbelastning som gennemsnit over en lang periode, {{fact fitness.defaultDays.fitness}} dage, medmindre intervals.icu siger andet. Den stiger langsomt og falder langsomt. Det er det, du har bygget op.
- **Træthed** er den samme belastning som gennemsnit over en kort periode, {{fact fitness.defaultDays.fatigue}} dage. Den hopper op efter en hård uge og falder efter hvile. Det er det, du bærer rundt på.
- **Form** er fitness minus træthed. Positiv betyder, at du bærer på mindre, end du har bygget op. Negativ betyder, at du tærer på det.

Alle tre tal er intervals.icu's og regnes ud dér ud fra de belastninger, intervals.icu har. Veloq viser dem, som de er, og lægger intet til. En aktivitet, som intervals.icu ikke har, flytter derfor ingen af dem. Et bibliotek uden intervals.icu har intet fitnessdiagram.

## Zonerne

Formdiagrammet under linjerne er farvet i zoner:

- **{{label formZones.highRisk}}**, meget negativ: meget træthed i forhold til den fitness, der ligger bag.
- **{{label formZones.optimal}}**: det område, hvor hård træning som regel bliver gennemført.
- **{{label formZones.greyZone}}**, omkring nul: hverken træt eller frisk.
- **{{label formZones.fresh}}**: udhvilet og klar til løb.
- **{{label formZones.transition}}**: så udhvilet, at du nok har mistet fitness.

De præcise grænser og regnestykket står i [fitness, træthed og form](../advanced/fitness-fatigue-and-form/). De er vejledende, ikke regler. Mange har det fint i kanten af en zone og dårligt midt i en.

**{{label settings.formDisplay}}** i indstillingerne for {{label settings.display}} vælger, om form vises som et tal eller som en procentdel af fitness. **{{label settings.formDisplayAuto}}** følger din intervals.icu-profil og viser et tal, hvis du ikke har nogen.

## Læs en enkelt dag

Træk hen over diagrammet for at læse en vilkårlig dag. Det lille gitter under perioden er det seneste år, ét felt pr. dag, og de farvede felter er den periode, du har valgt. Tryk eller træk på det, så tager dagens dato, aktiviteter og bevægelsestid periodens plads. Tryk på den linje, og dagen åbner. Har du lavet mere end én ting den dag, vælger du hvilken. Krydset bringer perioden tilbage.

**{{label fitnessScreen.rampRate}}** er, hvor meget din fitness har ændret sig over den seneste uge, som intervals.icu angiver den. En stejl stigning er den måde, folk kommer til skade på, så hold øje med den efter en række hårde uger.

Tryk på **{{label fitnessScreen.understandingMetrics}}** for at se de dage, der gælder, og hvor tallene kommer fra. [Hvis tal det er](../whose-number-it-is/) forklarer, hvorfor det betyder noget.

## Kalendersiden

**{{label fitnessScreen.places.calendar}}** giver dig et andet blik på de samme uger:

- **Ugekortet** sammenligner denne uge, måned eller længere periode med den tilsvarende periode før: aktiviteter, tid, distance og belastning. Der vises ingen pil, medmindre begge perioder ligger helt på din telefon.
- **Aktivitetskalenderen** er op til et års dage, farvet efter samlet bevægelsestid. Tryk og træk for at læse fitness, træthed, form, søvn og vægt for en dag.
- **Årssammenligningen** stiller i år op mod sidste år, måned for måned.

Hvis en besked siger, at en del af perioden endnu ikke er hentet, så tryk på den. Så kan du hente resten fra historikarket.
