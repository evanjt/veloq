---
title: Geplande trainingen en routes
description: Een training starten vanuit je intervals.icu-kalender, hoe de stappen lopen en een opgeslagen route volgen terwijl je opneemt.
sidebar:
  order: 4
translatedFrom: 9405e822c53bd3f6d4497a7129df274c4fdc4ab1
claims:
  - says: Planned workouts come from the intervals.icu calendar, and the record screen lists today's.
    proof: src/features/recording/components/RecordScreen.tsx
  - says: The plan is copied when the recording starts, and later changes to the calendar do not alter it.
    proof: src/features/recording/hooks/useInitRecordingEffect.ts
  - says: A timed step runs on the moving clock, a distance step on distance, and a step with neither waits for the athlete.
    proof: src/features/recording/lib/planFollow.ts
  - says: A target is shown in the plan's own units, with the figure worked out from the athlete's threshold beside it for power and heart rate.
    proof: src/features/recording/lib/planFollow.ts
  - says: The record screen also lists the sessions and races of your own week plan for today and the ones on no day, never a note, time away or a target, and a line already recorded from is not offered again.
    proof: src/features/recording/lib/recordEntry.ts
  - says: A line of a running, riding or swimming line whose words read as timed or distance steps, such as 4x8min hard, 2min easy, shows those steps in its sheet beside a switch, off for a new line, and a recording started from the line follows them only once the switch is on.
    proof: src/features/fitness/screens/PlanLineSheet.tsx
  - says: A target typed in a line's steps, such as 95-100% on a ride, becomes the step's target, converted by the threshold stored for the sport, and with none stored the percentage stands alone.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/plan_steps.rs
  - says: An activity saved from a line is joined to it, and the line's key is never sent with the upload.
    proof: src/features/recording/lib/saveReviewedRecording.ts
  - says: A line holding a strength workout keeps its own copy, taken when the workout was put on it, and starts from that copy, so a later change to the saved workout never alters a line already planned.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/plan_workouts.rs
  - says: A planned strength line such as a lift with sets, reps and weight is read into an exercise, and a line that cannot be read becomes a note.
    proof: modules/veloqrs/rust/veloqrs/src/strength/plan_line.rs
  - says: Routes offered to follow are the athlete's own saved routes for the sport that start near the phone.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/nearby_routes.rs
  - says: A section cannot be followed, only a route.
    proof: src/features/recording/hooks/useNearbyRouteOverlay.ts
---

Plan je je training in intervals.icu, dan kan Veloq het plan voor je starten. Een bibliotheek zonder kalender (alleen bestanden, Garmin of een gezondheidsbibliotheek) heeft geen geplande trainingen om aan te bieden.

## Starten vanuit een plan

Open **{{label recording.startActivity}}**. De geplande trainingen van vandaag staan daar. Tik op **{{label recording.startWithPlan}}** naast een training en het plan wordt gekoppeld. De opname start in de sport van de training, tenzij je op dat scherm een andere sport uit dezelfde familie hebt gekozen, fietsen of hardlopen. Dus **{{label activityTypes.VirtualRide}}** boven een geplande rit houdt het plan ook binnen, en **{{label activityTypes.Treadmill}}** boven een geplande run doet hetzelfde. Elke andere keuze, of geen, laat de sport van de training staan, en een sport die alleen de standaard is verandert nooit een plan.

{{walk feed-record}}

Veloq kopieert het plan als je start. Wijzig je de training halverwege in intervals.icu, dan houdt de opname de kopie waarmee hij begon. De voltooide activiteit wordt bij het uploaden gekoppeld aan het kalenderitem.

## Starten vanuit een regel van je weekplan

De sessies en wedstrijden van je eigen weekplan voor vandaag, en die op geen enkele dag, staan onder de trainingen van de kalender met dezelfde **{{label recording.startWithPlan}}**. Een notitie, tijd weg of een doel lees je en start je niet, dus die staat er nooit. Een regel met een krachttraining start vanuit zijn eigen kopie ervan, gemaakt toen je de training op de regel zette. De opgeslagen training later wijzigen of verwijderen raakt een al geplande regel dus nooit. Een gekopieerde sessie start vanuit zijn sets, en elke andere regel start een gewone opname van zijn sport, of van de sport uit dezelfde familie die je hebt gekozen, zoals hierboven. Als je opslaat wordt de activiteit aan de regel gekoppeld, en een regel waarvan al is opgenomen wordt niet opnieuw aangeboden. De opname weggooien laat de regel zoals hij was. De regel wordt nooit naar intervals.icu gestuurd: alleen een kalendertraining wordt met de upload gekoppeld.

### Stappen in een regel

Lezen de woorden van een regel als stappen voor zijn sport, zoals `4x8min hard, 2min easy`, dan toont het blad de stappen met hun tijden en afstanden onder de tekst, naast **Deze stappen volgen**. De schakelaar staat bij een nieuwe regel uit. Staat hij aan, dan voert een opname die vanuit de regel is gestart die stappen uit zoals die van een kalendertraining. Een regel waarvan de woorden niet als stappen lezen, een opgeslagen krachttraining en een sport zonder leesregel blijven tekst, en tonen noch de lijst noch de schakelaar. De woorden zo veranderen dat ze anders lezen zet de schakelaar weer uit.

Een doel in de woorden wordt het doel van de stap. Zo volgt `4x8min @ 95-100%, 2min easy` op een rit vier stappen van 8 minuten op 95 tot 100 % van de FTP, en toont de opname de stappenbalk. Veloq leest `% FTP`, watt, een vermogenszone, `% LTHR`, `% max. hartslag`, bpm, een hartslagzone en een tempo zoals `4:30/km`. Een percentage of zone zonder genoemde maat is vermogen, en alleen op een rit. Een percentage wordt omgerekend naar watt of bpm met de drempel die voor de sport is opgeslagen. Is er geen opgeslagen, dan staat het percentage alleen. Woorden die twee doelen noemen, of een doel dat Veloq niet kan plaatsen, blijven woorden.

## Hoe de stappen lopen

- Een getimede stap telt af op de bewegingsklok, dus een pauze eet er niet van af.
- Een stap op afstand eindigt als je hem hebt afgelegd.
- Een stap met geen van beide wacht tot je op **Volgende stap** tikt.
- Een doel verschijnt zoals het plan het schreef, en bij vermogen en hartslag staat het echte cijfer uit je drempel ernaast, zoals `75% FTP (180 W)`. Een tempodoel blijft zoals geschreven.

Een stapwissel wordt op het opnamescherm getoond. Hij wordt niet uitgesproken, niet gebuzzd en niet op het vergrendelscherm getoond, en hij sluit geen ronde.

## Een geplande krachtsessie

Een geplande krachttraining wordt regel voor regel gelezen. Een regel als `Squat 3x10 40 kg rest 90s` wordt een oefening met drie sets van tien, veertig kilo en negentig seconden rust. Een bereik als `3x8-12` plant het lagere getal. Een regel die Veloq niet kan lezen blijft als notitie bewaard, dus niets gaat verloren. [Krachttrainingen](../strength-workouts/) zegt hoe de sessie wordt opgenomen.

## Een opgeslagen route volgen

Tik op het opnamescherm op een routelijn op de kaart, of kies **{{label recording.routeOverlay.title}}**. Veloq biedt je eigen opgeslagen routes voor die sport die bij jou in de buurt beginnen, en dan **{{label recording.routeOverlay.allRoutes}}**. Er wordt niets gevolgd tot je er een kiest, en een sectie kan niet worden gevolgd.

Terwijl je volgt toont het scherm de resterende afstand. De volgende bocht wordt vooraf getoond en van de route afgaan wordt getoond zodra het gebeurt, met één trilling op Android. De bochtaanwijzingen blijven op het scherm. [Een route volgen](../../routes-and-sections/following-a-route/) heeft de regels voor erop, eraf en terug.
