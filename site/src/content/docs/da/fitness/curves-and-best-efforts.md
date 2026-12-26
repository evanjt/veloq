---
title: Kurver og bedste præstationer
description: Effekt- og tempokurverne på siden Præstation og skærmen med bedste præstationer, der viser dine rekorder.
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

Siden {{label fitnessScreen.places.performance}} svarer på "hvad er det bedste, jeg kan?", for alle længder af indsats på én gang.

{{walk tab-fitness}}

## Kurven

Vælg en sport og et interval. **{{label stats.powerCurve}}** (cykling) tegner din bedste effekt for hver varighed, fra nogle få sekunder til et par timer, langs bunden. Korte indsatser er til venstre, lange til højre, så en god sprinter og en god enkeltstartsrytter har forskelligt formede linjer. Skift til watt pr. kilo, hvis Veloq kender din vægt.

Løb har en **{{label stats.paceCurve}}** på samme måde, med distance i stedet for varighed, og svømning har sin egen. Tryk på et punkt for at åbne den aktivitet, der satte det.

To ting sidder på kurven:

- En stiplet **FTP-linje** med teksten "FTP setting". Den læser den FTP, der står i dine sportsindstillinger i intervals.icu.
- En **model** med kritisk effekt (CP) og W' (D' for løb). Det er intervals.icus modeller, og de vises kun, hvor den leverer kurven. Veloq tilpasser ingen selv, så en kurve, der er regnet ud på din telefon, viser dine bedste og ingen model.

Diagrammet siger tydeligt, når kurven er regnet ud på din telefon ud fra dine egne aktiviteter.

**Estimeret FTP** (eFTP) er det tal, intervals.icu leverede, og er tomt uden det.

For løb bytter en kontakt for **graduleret tempo** kurven ud med intervals.icus. Veloq regner ikke sin egen ud, så uden intervals.icu er der intet at vise.

## Bedste præstationer

Tryk på pokalen øverst i fanen Fitness for at åbne **{{label bestEffortsScreen.title}}**.

{{walk fitness-best-efforts}}

Vælg en periode (en uge til al tid), og du får et kort for hver sport:

- **Cykling:** fra 5 sekunder til 2 timer. <!-- figure: the checkpoints of the best efforts screen, a list not a constant -->
- **Løb:** fra 400 m til maratonløb, med miles og halvmaraton. <!-- figure: the checkpoints of the best efforts screen, a list not a constant -->
- **Svømning:** fra 100 m til 1500 m. <!-- figure: the checkpoints of the best efforts screen, a list not a constant -->

Cykling fører med watt, løb og svømning med tid. En række åbner den aktivitet, der satte den. En sport, dit bibliotek aldrig har haft, får intet kort: en løber ser kun løb, og cykling dukker op, når en cykelaktivitet har effekt. Et bibliotek uden nogen af dem viser i stedet én linje.

En bedste præstation, der er ny, siden du sidst så efter, er markeret: pokalen skinner, periodebrikken er fremhævet, værdien på dens række skinner i guld, og datoen får rekordfarven. En skærmlæser siger "{{label common.newBest}}" på den række. En linje under brikkerne lyder "{{label bestEffortsScreen.newSince_other}}" med de sportsgrene, der har en, eller "{{label bestEffortsScreen.nothingNew}}". En bedste præstation er kun ny, når en anden aktivitet nu har den, den aktivitet startede inden for en uge af dit seneste besøg eller senere, og dens tal slår det, du så. Ældre historik, der når telefonen senere, markeres ikke, og en bedste præstation, der falder ud af sit vindue, et tal, der regnes højere ud, eller et vindue, der tømmes, sænker ikke det tal, du så.

Et eksperimentelt kort, **{{label bestEffortsScreen.climbingBests}}**, kan slås til under eksperimentelle funktioner. Se [eksperimentelle funktioner](../../data/advanced/experimental-features/).

## På aktiviteten

En aktivitet, der har et etårs- eller al-tid-bedste, eller engang havde, viser det på sin første side under **{{label activityDetail.bestHeld.title}}**. Hver linje giver kontrolpunktet og tallet og så, om aktiviteten stadig har det. Et bedste, den har opgivet, siger, hvilken dag og hvorfor: slået, aktiviteten fjernet, dens datakilde ændret, eller det bedste faldt ud af året. Et slået bedste nævner den aktivitet, der tog det, og åbner den. Et bedste, Veloq først så som allerede holdt, gør ikke krav på nogen startdag.

## Detaljerne

[Effekt- og tempokurver](../advanced/power-and-pace-curves/) giver tilpasningen, vinduerne og den daglige eFTP.
