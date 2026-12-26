---
title: Hvil og skiver
description: Hvordan en hviletid vælges og tælles i et levende styrkepas, hvordan et glemt pas opdages, og hvordan Veloq vælger skiver til en vægt.
sidebar:
  order: 3
translatedFrom: 41a842b093c7701fb3b6ce5db51b98af545bc320
claims:
  - says: A rest is off until you set one, and the menu lists a set of presets plus any stored value that is not among them.
    proof: src/features/recording/lib/strengthRest.ts#restOptions
  - says: A default rest is applied to an exercise when it is added, from the one set in Recording settings.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/strength/live.rs#take_default_rest
  - says: The rest steps by a fixed number of seconds while it runs.
    proof: modules/veloqrs/rust/veloqrs/src/strength/weight.rs#step_sizes
  - says: A workout started from an old session takes the median rest between its sets, rounded to a step and held within a range.
    proof: modules/veloqrs/rust/veloqrs/src/strength/live_edit/from_rows.rs#inferred_rest
  - says: Lifts done in turn with a short median rest between them are brought back as a superset.
    proof: modules/veloqrs/rust/veloqrs/src/strength/live_edit/from_rows.rs#SUPERSET_REST_SECS
  - says: Grouped lifts alternate set by set, and the rest waits for the end of the round.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/strength/live.rs
  - says: After a time with nothing ticked the workout is stopped at its last activity, and saved later.
    proof: modules/veloqrs/rust/veloqrs/src/strength/live_edit.rs#FORGOTTEN_AFTER_SECS
  - says: The end of a rest is a scheduled notification with the system's default sound, and a timer presents it when the app is in front.
    proof: src/features/recording/lib/liveActivity/restAlert.ts#notificationRestAlertPort
  - says: Weight steps are 2 kg for dumbbells and kettlebells, 2.5 kg for other equipment, and 5 lb.
    proof: modules/veloqrs/rust/veloqrs/src/strength/weight.rs#step_sizes
  - says: Weights are compared in whole micrograms, within a tolerance that absorbs a pound conversion.
    proof: modules/veloqrs/rust/veloqrs/src/strength/loading.rs#ROUNDING
  - says: A fixed dumbbell or kettlebell that is the weight asked for is used before any plates.
    proof: modules/veloqrs/rust/veloqrs/src/strength/loading.rs#load
  - says: A lift takes the bars of its own kind first, the lightest first, and a later kind only when no bar of an earlier one can make the weight.
    proof: modules/veloqrs/rust/veloqrs/src/strength/loading.rs#bar_kinds
  - says: Of the ways to make a weight, the one with the fewest plates is chosen, then the one with the heavier plates first.
    proof: modules/veloqrs/rust/veloqrs/src/strength/loading.rs#beats
  - says: Plates are shared by every side loaded at once, so two dumbbells share them over four sides.
    proof: modules/veloqrs/rust/veloqrs/src/strength/loading.rs#load
  - says: A weight the setup cannot make is answered with the nearest weights below and above.
    proof: modules/veloqrs/rust/veloqrs/src/strength/loading.rs#Loading
---

Denne side handler om tallene bag to ting i et levende styrkepas: hvilen mellem sæt og skiverne på stangen.

## Hvil

### At sætte en

En hvil er **slået fra**, indtil du sætter den. For én øvelse, eller én gruppe af øvelser, tilbyder menuen {{fact recording.restPresetsSeconds}} sekunder, hvor 0 er slået fra. En gemt værdi, der ikke står på listen, tilføjes til den. Mens en hvil kører, kan du ændre den i trin på 15 s. <!-- figure: the rest step of step_sizes in strength/weight.rs, a match arm no fact reader takes -->

En standardhvil ligger under **{{label recording.settings}}**, **{{label strength.equipment.group}}**, og gives til hver øvelse, når du tilføjer den.

### Hvil aflæst fra et gammelt pas

Når du starter fra et tidligere pas, regner Veloq den hvil ud, du holdt, ud fra de huller, den kan se mellem dine sæt. Den tager **medianen**, runder den til et trin på {{fact recording.inferredRestStepSeconds}} s og holder den mellem {{fact recording.inferredRestSeconds.min}} og {{fact recording.inferredRestSeconds.max}} s. Uden et hul at læse lader den hvilen være uden værdi.

To løft, der tages efter hinanden, med en median hvil mellem sig på under {{fact recording.supersetRestSeconds}} s, kommer tilbage som et **superset** i stedet for to adskilte øvelser.

### Grupperede løft

Løft i et superset eller en cirkel skifter sæt for sæt. Hvilen venter til slutningen af runden, ikke mellem løftene inde i den.

### Et pas, du glemte

Hvis der går {{fact recording.forgottenHours}} timer siden det seneste af starten, det sidst afkrydsede sæt og starten på en hvil, stopper Veloq passet på det seneste tidspunkt, så et pas, der blev ladt køre, ikke optager et helt døgn. Det gemmer sig selv {{fact recording.assumedSaveHours}} timer efter det tidspunkt, aldrig mens dets gennemgang er på skærmen.

### Hvilealarmen

Slutningen på en hvil er en almindelig planlagt notifikation med titlen **{{label strength.nowBar.restOver}}** og systemets standardlyd. Mens appen er i live, viser en timer selv alarmen i stedet for den planlagte. Den kræver, at notifikationer er tilladt. Alarmen forsvinder, når det næste sæt starter, og når løftet er afsluttet, gemt eller kasseret.

Systemet bestemmer det nøjagtige øjeblik, det leverer en planlagt notifikation, og Android kan levere en for sent. Veloq har kun målt det på en emulator, ikke på en telefon, så se alarmen som et puf og ikke som et stopur.

## Skiver

Du angiver, hvad du ejer, under **{{label recording.settings}}**, **{{label strength.equipment.group}}**, **{{label strength.equipment.title}}**: dine **{{label strength.equipment.bars}}**, dine **{{label strength.equipment.plates}}** og dine **{{label strength.equipment.fixed}}**. Fokusvisningen tegner så skiverne for hver side af stangen.

### Trin

Et tryk på en vægt flytter den ét trin: 2 kg for håndvægte og kettlebells, 2,5 kg for alt andet, eller 5 lb, hvis du bruger pund. En gentagelse går 1 ad gangen, og et hold 5 sekunder. <!-- figure: the step sizes of step_sizes in strength/weight.rs, a match arm no fact reader takes -->

### Hvordan en vægt laves

Veloq vælger i denne rækkefølge:

{{diagram plates-are-chosen}}

1. **Et fast stykke.** Hvis du ejer en håndvægt eller kettlebell, der er den vægt, bruges den uden skiver. Et løft med håndvægt i begge hænder kræver to af dem, og et ensidigt løft eller et kettlebell-løft én.
2. **En stang af løftets egen slags.** Et løft med vægtstang tager først din vægtstang, den letteste først, og din EZ-stang kun, når ingen vægtstang kan lave vægten. Et løft opkaldt efter EZ-stangen gør det omvendte. Et håndvægtsløft tager et håndvægtshåndtag. Fokusvisningen nævner stangen og dens vægt.
3. **Færrest skiver.** Af de måder, man kan lave den samme vægt på en stang, tager den den med færrest skiver, og blandt dem den med de tungere skiver nærmest stangen.

Skiver tælles for hver side, der lastes samtidig. To håndvægte har to håndtag og fire sider, så en skive, du ejer fire af, er én på hver side, og et par skiver er én pr. side af en enkelt stang.

En vægt sammenlignes i hele mikrogram med en tolerance på {{fact recording.plateToleranceGrams}} g. Det er bredt nok til, at en vægt skrevet i pund og omregnet lander på de skiver, der laver den, og snævert nok til, at ingen rigtig skive forveksles med en anden.

### En vægt, der ikke kan laves

Hvis opsætningen ikke kan lave vægten, runder Veloq den ikke af. Fokusvisningen siger det og nævner den nærmeste vægt under og den nærmeste over, som dine skiver kan lave, eller den, der findes, hvis der kun er én side.

Under **{{label strength.equipment.title}}** kan du også **{{label strength.equipment.share}}** din opsætning, **{{label strength.equipment.import}}** en og **{{label strength.equipment.clear}}**. En import erstatter den opsætning, du har.
