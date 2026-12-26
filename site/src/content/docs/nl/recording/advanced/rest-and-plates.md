---
title: Rust en plaatjes
description: Hoe een rusttijd wordt gekozen en geteld in een live krachttraining, hoe een vergeten training wordt opgemerkt en hoe Veloq plaatjes kiest voor een gewicht.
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

Deze pagina gaat over de cijfers achter twee dingen in een live krachttraining: de rust tussen sets en de plaatjes op de stang.

## Rust

### Er een instellen

Een rust staat **uit** tot je er een instelt. Voor één oefening, of één groep oefeningen, biedt het menu {{fact recording.restPresetsSeconds}} seconden, waarbij 0 uit is. Een bewaarde waarde die niet in de lijst staat wordt eraan toegevoegd. Terwijl een rust loopt, kun je hem aanpassen in stappen van 15 s. <!-- figure: the rest step of step_sizes in strength/weight.rs, a match arm no fact reader takes -->

Een standaardrust staat onder **{{label recording.settings}}**, **{{label strength.equipment.group}}**, en wordt aan elke oefening gegeven als je die toevoegt.

### Rust afgelezen uit een oude training

Als je start vanuit een eerdere sessie, rekent Veloq de rust uit die je nam, uit de pauzes die het tussen je sets ziet. Het neemt de **mediaan**, rondt af op een stap van {{fact recording.inferredRestStepSeconds}} s en houdt de uitkomst tussen {{fact recording.inferredRestSeconds.min}} en {{fact recording.inferredRestSeconds.max}} s. Is er geen pauze om te lezen, dan blijft de rust leeg.

Twee oefeningen die om en om zijn gedaan, met een mediane rust ertussen onder {{fact recording.supersetRestSeconds}} s, komen terug als een **superset** in plaats van twee losse oefeningen.

### Gegroepeerde oefeningen

Oefeningen in een superset of circuit wisselen set voor set af. De rust wacht tot het einde van de ronde, niet tussen de oefeningen erin.

### Een training die je vergat

Als er {{fact recording.forgottenHours}} uur voorbij is sinds de laatste van de start, de laatst afgevinkte set en het begin van een rust, stopt Veloq de training op dat laatste moment, zodat een training die blijft doorlopen geen hele dag opneemt. Hij slaat zichzelf {{fact recording.assumedSaveHours}} uur na dat moment op, nooit terwijl zijn overzicht op het scherm staat.

### Het rustsignaal

Het einde van een rust is een gewone geplande melding met de titel **{{label strength.nowBar.restOver}}** en het standaardgeluid van het systeem. Zolang de app leeft, toont een timer het signaal zelf in plaats van de geplande melding. Meldingen moeten daarvoor zijn toegestaan. Het signaal gaat weg als de volgende set begint, en als de training is afgerond, opgeslagen of weggegooid.

Het systeem bepaalt het precieze moment waarop het een geplande melding aflevert, en Android kan er een te laat afleveren. Veloq heeft dit alleen op een emulator gemeten, niet op een telefoon, dus zie het signaal als een seintje en niet als een stopwatch.

## Plaatjes

Je geeft op wat je hebt onder **{{label recording.settings}}**, **{{label strength.equipment.group}}**, **{{label strength.equipment.title}}**: je **{{label strength.equipment.bars}}**, je **{{label strength.equipment.plates}}** en je **{{label strength.equipment.fixed}}**. De focusweergave tekent dan de plaatjes voor elke kant van de stang.

### Stappen

Een tik op een gewicht verplaatst het met één stap: 2 kg voor dumbbells en kettlebells, 2,5 kg voor al het andere, of 5 lb als je ponden gebruikt. Een herhaling stapt met 1 en een hold met 5 seconden. <!-- figure: the step sizes of step_sizes in strength/weight.rs, a match arm no fact reader takes -->

### Hoe een gewicht wordt gemaakt

Veloq kiest in deze volgorde:

{{diagram plates-are-chosen}}

1. **Een vast stuk.** Als je een dumbbell of kettlebell hebt met dat gewicht, wordt die zonder plaatjes gebruikt. Een dumbbelloefening met twee handen heeft er twee nodig, een oefening met één kant of een kettlebell er één.
2. **Een stang van de eigen soort van de oefening.** Een barbelloefening neemt eerst je barbell, de lichtste eerst, en je EZ-stang alleen als geen barbell het gewicht kan maken. Een oefening die naar de EZ-stang is genoemd doet het omgekeerde. Een dumbbelloefening neemt een dumbbellgreep. De focusweergave noemt de stang en zijn gewicht.
3. **De minste plaatjes.** Van de manieren om hetzelfde gewicht op een stang te maken, neemt het die met de minste plaatjes, en daarbinnen die met de zwaardere plaatjes dichter bij de stang.

Plaatjes worden geteld voor elke kant die tegelijk wordt geladen. Twee dumbbells hebben twee grepen en vier kanten, dus een plaatje waarvan je er vier hebt is er één per kant, en een paar plaatjes is er één per kant van één stang.

Een gewicht wordt in hele microgrammen vergeleken, met een tolerantie van {{fact recording.plateToleranceGrams}} g. Dat is breed genoeg dat een gewicht dat je in ponden typt en omrekent op de plaatjes landt die het maken, en smal genoeg dat geen echt plaatje voor een ander wordt aangezien.

### Een gewicht dat niet kan

Kan je opstelling het gewicht niet maken, dan rondt Veloq het niet af. De focusweergave zegt dat en noemt het dichtstbijzijnde gewicht eronder en erboven dat je plaatjes kunnen maken, of het ene dat bestaat als er maar één kant is.

Onder **{{label strength.equipment.title}}** kun je je opstelling ook **{{label strength.equipment.share}}**, er een **{{label strength.equipment.import}}** en **{{label strength.equipment.clear}}**. Een import vervangt de opstelling die je hebt.
