---
title: Geplande trainingen en routes
description: Een training starten vanuit je intervals.icu-kalender, hoe de stappen lopen en een opgeslagen route volgen terwijl je opneemt.
sidebar:
  order: 4
translatedFrom: 23049c78fc949a0acd8c50a158b32f59358ac15b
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
  - says: A target typed in a line's steps, such as 95-100% on a cycling workout, becomes the step's target, converted by the threshold stored for the sport, and with none stored the percentage stands alone.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/plan_steps.rs
  - says: An activity saved from a line is joined to it, and with Keep my plan in step off the line is never sent, and only a calendar workout's number goes with the upload.
    proof: src/features/recording/lib/saveReviewedRecording.ts
  - says: A line holding a strength workout keeps its own copy, taken when the workout was put on it, and starts from that copy, so a later change to the saved workout never alters a line already planned.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/plan_workouts.rs
  - says: A planned strength line such as a lift with sets, reps and weight is read into an exercise, and a line that cannot be read becomes a note.
    proof: modules/veloqrs/rust/veloqrs/src/strength/plan_line.rs
  - says: The plan entry chosen in a strength review is kept with the session, and a session saved by itself answers that entry.
    proof: modules/veloqrs/rust/veloqrs/src/strength/recording.rs
  - says: An open session or race of today or a past day can be given an activity afterwards, from its day, and the choice can be changed or removed with one Undo.
    proof: src/features/fitness/lib/weekPlanSheet.ts
  - says: A saved recording keeps when each followed step began and ended, in the saved activity's time, moved with the review's trim as laps are, and a step the trim took whole is dropped.
    proof: src/features/recording/lib/savedLaps.ts#rebaseSteps
  - says: A step log too long to keep loses its words first, and one too long even then is not kept, while the activity is saved.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/plan_step_logs.rs#bounded_body
  - says: An activity's page shows the plan entry it answers under its labels, and its menu adds it to an entry, changes its entry, adds a new entry from it, or says it is in no plan.
    proof: src/features/fitness/lib/activityPlan.ts
  - says: Routes offered to follow are the athlete's own saved routes for the sport that start near the phone.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/nearby_routes.rs
  - says: A section cannot be followed, only a route.
    proof: src/features/recording/hooks/useNearbyRouteOverlay.ts
---

Plan je je training in intervals.icu, dan kan Veloq het plan voor je starten. Een bibliotheek zonder kalender (alleen bestanden, Garmin of een gezondheidsbibliotheek) heeft geen geplande trainingen om aan te bieden, maar je eigen plan werkt nog steeds. Hoe je het schrijft staat bij [je training plannen](../../fitness/planning/).

## Starten vanuit een plan

Open **{{label recording.startActivity}}**. De geplande trainingen van vandaag staan daar. Tik op **{{label recording.startWithPlan}}** naast een training en het plan wordt gekoppeld. De opname start in de sport van de training, tenzij je op dat scherm een andere sport uit dezelfde familie hebt gekozen, fietsen of hardlopen. Dus **{{label activityTypes.VirtualRide}}** boven een geplande rit houdt het plan ook binnen, en **{{label activityTypes.Treadmill}}** boven een geplande run doet hetzelfde. Elke andere keuze, of geen, laat de sport van de training staan, en een sport die alleen de standaard is verandert nooit een plan.

{{walk feed-record}}

Veloq kopieert het plan als je start. Wijzig je de training halverwege in intervals.icu, dan houdt de opname de kopie waarmee hij begon. De voltooide activiteit wordt bij het uploaden gekoppeld aan het kalenderitem.

## Starten vanuit een regel van je weekplan

Een nieuwe hardloop-, fiets- of zwemregel kan stappen uit **{{label weekPlan.buildSteps}}** halen voordat hij wordt opgeslagen. Wijzig je de stappen van een opgeslagen training, dan toont Veloq de komende items die er een kopie van hebben, elk met een schakelaar. Zet de items aan die de wijziging moeten krijgen en tik op toepassen. Eén keer Ongedaan maken zet ze terug. Kopieën die je sindsdien hebt bewerkt en dagen die al voorbij zijn, staan er niet tussen.

De sessies en wedstrijden van je eigen weekplan voor vandaag, en die op geen enkele dag, staan onder de trainingen van de kalender met dezelfde **{{label recording.startWithPlan}}**. Een notitie, tijd weg of een doel lees je en start je niet, dus die staat er nooit. Een regel met een krachttraining start vanuit zijn eigen kopie ervan, gemaakt toen je de training op de regel zette. De opgeslagen training later wijzigen of verwijderen raakt een al geplande regel dus nooit. Een gekopieerde sessie start vanuit zijn sets, en elke andere regel start een gewone opname van zijn sport, of van de sport uit dezelfde familie die je hebt gekozen, zoals hierboven. Als je opslaat wordt de activiteit aan de regel gekoppeld, en een regel waarvan al is opgenomen wordt niet opnieuw aangeboden. De opname weggooien laat de regel zoals hij was. De regel blijft in Veloq tenzij je **{{label planExchange.switch}}** aanzet op de pagina **{{label planReminder.pageTitle}}**. Met de schakelaar aan wordt de regel verstuurd met zijn dag, sport, woorden, tijd, afstand, stappen en notitie, en kan de koppeling ook mee. Met de schakelaar uit gaat alleen het nummer van een kalendertraining mee met de upload, zoals voorheen. Zie [plannen uitwisselen](../../sources/exchanging-plans/).

## De vermelding kiezen waar een opname op antwoordt

Het overzicht van een opname heeft een rij **{{label recording.plan.row}}** als de opname van een vermelding kwam, of deze week er een open heeft. Hij toont de vermelding, of **{{label recording.plan.choose}}**. Tik erop om een andere open vermelding van de week te kiezen, eigen of uit de kalender, of **{{label recording.plan.none}}**. Hij vraagt nooit iets en houdt Opslaan nooit tegen. De keuze wordt meteen in Veloq opgeslagen, zonder netwerk, dus de vermelding staat direct als gedaan. Het nummer van de kalendertraining gaat alleen met de upload naar intervals.icu mee als de vermelding waarop je antwoordt de training is waarmee je startte. Elke andere keuze, of geen, stuurt geen nummer. Geen na een start vanuit een vermelding laat de activiteit in geen plan, dus de eigen koppeling van de kalender brengt hem niet terug.

### Stappen in een regel

Lezen de woorden van een regel als stappen voor zijn sport, zoals `4x8min hard, 2min easy`, dan toont het blad de stappen met hun tijden en afstanden onder de tekst, naast **Deze stappen volgen**. De schakelaar staat bij een nieuwe regel uit. Staat hij aan, dan voert een opname die vanuit de regel is gestart die stappen uit zoals die van een kalendertraining. Een regel waarvan de woorden niet als stappen lezen, een opgeslagen krachttraining en een sport zonder leesregel blijven tekst, en tonen noch de lijst noch de schakelaar. De woorden zo veranderen dat ze anders lezen zet de schakelaar weer uit.

Een doel in de woorden wordt het doel van de stap. Zo volgt `4x8min @ 95-100%, 2min easy` op een fietstraining vier stappen van 8 minuten op 95 tot 100 % van de FTP, en toont de opname de stappenbalk. Veloq leest `% FTP`, watt, een vermogenszone, `% LTHR`, `% max. hartslag`, bpm, een hartslagzone en een tempo zoals `4:30/km`. Een percentage of zone zonder genoemde maat is vermogen, en alleen op een fietstraining. Een percentage wordt omgerekend naar watt of bpm met de drempel die voor de sport is opgeslagen. Is er geen opgeslagen, dan staat het percentage alleen. Woorden die twee doelen noemen, of een doel dat Veloq niet kan plaatsen, blijven woorden. <!-- figure: an example of a line's words, not a stored figure -->

## Een activiteit er achteraf aan geven

Open de dag van de vermelding vanuit het scherm Plan. Een sessie of wedstrijd van vandaag of een eerdere dag zonder activiteit toont **{{label weekPlan.chooseActivity}}**. Tik erop en kies uit de lijst. De activiteiten van de eigen dag van de vermelding staan eerst, dan de dichtstbijzijnde dagen, en de pijlen verplaatsen de lijst een week. Er wordt niets voor je gekozen. Eén tik op een rij geeft de activiteit aan de vermelding en sluit de lijst.

Een activiteit die al op een andere vermelding staat zegt dat op zijn rij, en hem nemen verplaatst hem: de melding noemt de vermelding waar hij vandaan kwam. Heeft een vermelding eenmaal een activiteit, dan biedt zijn menu **{{label weekPlan.changeActivity}}**, **{{label weekPlan.addAnotherActivity}}** en **{{label weekPlan.removeActivity}}**, elk één wijziging met één Ongedaan maken. Een activiteit weghalen die intervals.icu had gekoppeld laat hem in geen plan, zodat de volgende synchronisatie hem niet terugbrengt. Een koppeling door intervals.icu zegt **{{label weekPlan.pairedOnSource}}**. Het werkt hetzelfde op je eigen vermeldingen en op trainingen en wedstrijden uit de kalender, en er wordt niets naar intervals.icu gestuurd. Een activiteit op een andere dag blijft op zijn eigen dag. Alleen de vermelding toont hem als gedaan.

## De vermelding kiezen vanuit de activiteit

Een activiteit die op een planvermelding antwoordt toont onder zijn labels een rij **{{label weekPlan.planRow}}**, met de naam en dag van de vermelding. Tik erop om die dag te openen. Zonder vermelding tekent de pagina niets en stelt hij niets voor.

Het menu van de activiteit heeft **{{label weekPlan.addToPlan}}**, of **{{label weekPlan.changePlanEntry}}** als hij een vermelding heeft. De lijst toont de vermeldingen van de week met de eigen dag van de activiteit eerst, en de pijlen verplaatsen de week. Een vermelding die al een activiteit heeft zegt dat, en deze wordt ernaast gezet. Onderaan neemt **{{label weekPlan.newFromActivity}}** de dag, sport en naam van de activiteit en laat de geplande tijd en afstand leeg. **{{label weekPlan.notInPlan}}** verschijnt alleen als de activiteit een vermelding heeft. Elke keuze is één wijziging met één Ongedaan maken.

## Hoe de stappen lopen

- Een getimede stap telt af op de bewegingsklok, dus een pauze eet er niet van af.
- Een stap op afstand eindigt als je hem hebt afgelegd.
- Een stap met geen van beide wacht tot je op **{{label recording.workoutNext}}** tikt. De gids zegt **{{label recording.workoutPressNext}}** naast de stap en toont geen aftelling.
- Een helling toont het doel dat je hebt bereikt, dus halverwege een helling van 100 naar 200 W leest de gids 150 W.
- Een doel verschijnt zoals het plan het schreef, en bij vermogen en hartslag staat het echte cijfer uit je drempel ernaast, zoals `75% FTP (180 W)`. Een tempodoel blijft zoals geschreven.

Als je opslaat bewaart Veloq met de activiteit wanneer elke stap begon en eindigde, en zijn tab met grafieken toont ze onder **{{label activityDetail.planSteps.title}}**. Zie [in een activiteit](../../activities-and-the-map/inside-an-activity/). Een trim in het overzicht verplaatst de stappen mee, zoals hij de rondes verplaatst, en een stap die helemaal is weggetrimd is weg. Een stap die je nooit bereikte blijft in de lijst als **{{label activityDetail.planSteps.notReached}}**. Een zeer lang plan houdt zijn stappen zonder hun woorden, en een nog langer plan houdt er geen. De activiteit wordt in beide gevallen opgeslagen.

Een stapwissel wordt op het opnamescherm getoond. Het vergrendelscherm toont de huidige stap, zijn doel en de resterende tijd of afstand, zoals `Stap 3 van 8 · 250–270 W · nog 2:40`: op Android in de melding, op een iPhone in de Live Activity. Een stap die niet op tijd of afstand is ingesteld zegt dat hij op je wacht. Een stapwissel wordt niet uitgesproken. Elke stap die eindigt sluit een ronde op zijn eigen grens, dus de rondes komen overeen met het plan. Je telefoon trilt alleen bij elke wissel als je Trillen bij elke stap aanzet op de pagina Trainingsplan, wat uit staat tot je dat doet.

## De stappen delen als trainingsbestand

Open een opgeslagen regel van je weekplan die als stappen leest, en **{{label weekPlan.shareFit}}** stuurt ze als FIT-trainingsbestand, dat een app of apparaat dat trainingsbestanden leest kan openen. Percentages van een drempel worden omgerekend naar watt of slagen per minuut uit je opgeslagen drempels. Een doel dat het bestand niet kan houden wordt weggelaten, en het blad zegt boven de knop welke stap wat verloor: een helling blijft als zijn bereik, een bereik van zones als zijn eerste zone, een percentage zonder opgeslagen drempel valt weg, en notities voorbij het veld worden afgekapt. Bewerk de regel en sla hem op voor je deelt, want het bestand wordt gemaakt van de opgeslagen regel.

## Een geplande krachtsessie

Een geplande krachttraining wordt regel voor regel gelezen. Een regel als `Squat 3x10 40 kg rest 90s` wordt een oefening met drie sets van tien, veertig kilo en negentig seconden rust. Een bereik als `3x8-12` plant het lagere getal. Een regel die Veloq niet kan lezen blijft als notitie bewaard, dus niets gaat verloren. [Krachttrainingen](../strength-workouts/) zegt hoe de sessie wordt opgenomen.

## Een opgeslagen route volgen

Tik op het opnamescherm op een routelijn op de kaart, of kies **{{label recording.routeOverlay.title}}**. Veloq biedt je eigen opgeslagen routes voor die sport die bij jou in de buurt beginnen, en dan **{{label recording.routeOverlay.allRoutes}}**. Er wordt niets gevolgd tot je er een kiest, en een sectie kan niet worden gevolgd.

Terwijl je volgt toont het scherm de resterende afstand. De volgende bocht wordt vooraf getoond en van de route afgaan wordt getoond zodra het gebeurt, met één trilling op Android. De bochtaanwijzingen blijven op het scherm. [Een route volgen](../../routes-and-sections/following-a-route/) heeft de regels voor erop, eraf en terug.
