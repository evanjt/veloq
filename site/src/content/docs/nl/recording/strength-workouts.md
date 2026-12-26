---
title: Krachttrainingen
description: Een krachtsessie set voor set opnemen, rusten tussen sets, je stangen en schijven instellen en trainingen erin en eruit krijgen.
sidebar:
  order: 5
translatedFrom: 26e09099d3ade8e689e444a455d9cb5bea5493c7
claims:
  - says: Weight Training opens the strength recorder, which starts empty, from a plan, from a previous session or from a saved workout.
    proof: src/features/recording/components/StrengthStart.tsx
  - says: A workout can be saved and started again, and the phone cannot rename or delete a saved workout.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/strength/saved.rs
  - says: Lifts grouped as a superset or circuit alternate set by set, and rest waits for the end of the round.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/strength/live.rs
  - says: An exercise that is added brings the sets from the last session that had it.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/strength/live.rs
  - says: Rest is off until it is set, and has presets to choose from.
    proof: src/features/recording/lib/strengthRest.ts
  - says: A live workout is kept in the database as it changes, so it survives a restart, and only one is live at a time.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/strength/live.rs
  - says: Warm-up sets are left out of the saved file and the summary.
    proof: modules/veloqrs/rust/veloqrs/src/strength/summary.rs
  - says: The equipment screen lists bars, plates and fixed weights, and the focus view draws the plates for each side.
    proof: modules/veloqrs/rust/veloqrs/src/strength/loading.rs
  - says: Plates are chosen by the fewest plates, then the heaviest first, and when a weight cannot be made the nearest two are named.
    proof: modules/veloqrs/rust/veloqrs/src/strength/loading.rs
  - says: On Android a Garmin watch running Veloq's data field follows the live workout, its presses move the workout on the phone, and the last one can be undone.
    proof: src/features/recording/lib/strengthWatch.ts
  - says: A lift the watch pauses shows how far in it paused and your sets, can be finished at the pause or resumed on the phone, and offers to finish once the watch has gone quiet.
    proof: src/features/recording/components/StrengthWatchPaused.tsx
  - says: The watch sheet names the watch, says when it was last heard and whether the plan is on it, and offers the fix, such as sending the plan again, when something is wrong.
    proof: src/features/recording/components/StrengthWatchSheet.tsx
  - says: A strength entry of today's plan, or one on any day of this week, that holds sets and is not yet answered heads the watch's start list, and a lift begun from it uses the entry's own sets and answers the entry when finished.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/strength/watch_link.rs
  - says: A stopped workout left on its review is saved when the watch starts the next one, and one with no set ticked is put aside instead.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/strength/live.rs#start_live_strength_session_with
  - says: A stopped workout saves itself a while after its stop, or once the watch's copy is stored, and one left running is stopped at the last thing done and saved later, never while its review is on screen.
    proof: modules/veloqrs/rust/veloqrs/src/strength/recording.rs#settle_due_lift
  - says: A stopped workout's review offers Start another workout, which saves the stopped one, and a lift that ended with no set ticked waits on the start screen for a day to be logged by hand or discarded.
    proof: modules/veloqrs/rust/veloqrs/src/objects/strength_live.rs#start_data
  - says: A watch press lands on the set it was made for after sets are added or removed on the phone, and of one set changed on both, the later change to its reps or weight stands.
    proof: modules/veloqrs/rust/veloqrs/src/strength/watch_link/apply.rs#take_press
  - says: A workout is finished with a name, and one line per exercise can be written into the activity's description.
    proof: modules/veloqrs/rust/veloqrs/src/strength/summary.rs
  - says: On a lift this phone recorded, the page lists the recordings of that day from elsewhere to pair with.
    proof: src/features/activity/components/LiftPairingControl.tsx#LiftPairingControl
  - says: A paired lift's Where it is list says its sources are linked as one activity and unpairs it, or says why it cannot be unpaired.
    proof: src/features/activity/components/ActivityPlaces.tsx#ActivityPlacesList
  - says: Pairing puts the phone's session, sets and sources onto the watch's recording, keeps the phone's file beside the watch's, and the phone's own row goes.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/lift_pairing.rs#pair_lift
  - says: The watch's sets are set aside when the phone's sets replace them, so parting gives them back.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/lift_pairing.rs#set_aside_partner_sets
  - says: Unpairing stores the phone's side again from its own file, and the row keeps the rest.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/lift_pairing.rs#part_lift
  - says: A pair made or parted by hand is kept through later syncs, and a recording parted from its pair is not paired again by Veloq.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/lift_pairing.rs#holds_parted
  - says: When intervals.icu already holds the watch's copy, the phone's lift upload is closed as landed and nothing is sent; otherwise it is owed under the paired workout.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/ride_uploads.rs#settle_on_join
  - says: When the watch's file holds finished sets after every set the phone has, the lift's page asks once whether to keep the phone's sets or add the watch's with blank reps, and the answer is kept.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/lift_pairing.rs#watch_question_of
---

Een krachtsessie wordt set voor set opgenomen, niet als klok en kaart. Veloq bewaart het gewicht, de herhalingen en de rust van elke set, en een hartslag als er een sensor is gekoppeld.

## Starten

Open **{{label recording.startActivity}}**, kies Krachttraining en start hem. Het startscherm biedt:

- **{{label strength.recorder.startEmpty}}**.
- **{{label strength.build.title}}**, die een training opslaat zonder hem te starten. Zie hieronder.
- **{{label recording.startWithPlan}}**, als je kalender voor vandaag een krachttraining heeft.
- **{{label strength.recorder.logPast}}**, een formulier voor een sessie die je niet live hebt opgenomen.
- **{{label strength.recorder.import}}**, voor een trainingsbestand.
- Een lijst van je recente trainingen, om opnieuw te starten. Twee sessies met dezelfde oefeningen tellen als één item.
- **{{label strength.recorder.savedWorkouts}}** en **{{label strength.recorder.removedWorkouts}}**, die je kunt terugzetten. Een opgeslagen training kan vanaf de telefoon worden gestart en gedeeld. Hernoemen of verwijderen gebeurt in de gekoppelde browser, niet op de telefoon.

{{gallery strength-start history}}

## Een training bouwen

**{{label strength.build.title}}** somt je oefeningen op in volgorde. Elke oefening heeft zijn sets, en een tik op een set opent zijn herhalingen of tijd, gewicht en warming-up op een toetsenbord. **{{label strength.recorder.addExercise}}** opent de oefeningenkiezer. Twee knoppen verplaatsen een oefening omhoog of omlaag, en **{{label strength.recorder.groupWithNext}}** maakt er een groep met de volgende van. De rust na een oefening, of na zijn groep, heeft een eigen stepper. Niets vraagt slepen.

Elke set die je bouwt is een geplande set. Niets is gedaan tot je het doet. Een opgeslagen training heeft een naam nodig en staat onder **{{label strength.recorder.savedWorkouts}}**.

Dezelfde pagina opent vanuit een planvermelding op een dag met krachttraining: **{{label weekPlan.buildWorkout}}** bouwt de eigen kopie van de vermelding, en **{{label strength.build.saveForReuse}}** bewaart hem ook als opgeslagen training. Een opgeslagen training later wijzigen verandert nooit een vermelding die ervan is gebouwd. De tijd van de vermelding blijft leeg tenzij je hem typt, want Veloq rekent er geen uit de sets.

## Tijdens de training

Elke oefening heeft een rij per set: het gewicht, de herhalingen en een vinkje. Tik op een cijfer om het te typen, tik op het vinkje als de set klaar is. Een wijziging in een set werkt door in de sets eronder die dezelfde waarde hadden. Het menu van een set markeert hem als warming-up, als linker- of rechterkant, of laat je hem als volgende doen. Het menu van een oefening stelt zijn rust in, verwijdert hem of groepeert hem met die erboven of eronder.

Twee gegroepeerde oefeningen zijn een **{{label strength.recorder.superset}}**, en drie of meer een **{{label strength.recorder.circuit}}**. Ze wisselen set voor set af, en de rust wacht tot het eind van de ronde.

Een oefening die je toevoegt neemt de sets mee uit de laatste sessie waarin hij zat, gemarkeerd met hoe lang geleden, zodat je begint bij wat je deed. Een oefening die nieuw voor je is begint met één lege set.

{{gallery strength-live-workout mid-set}}

De balk onderaan noemt de set die je onderhanden hebt. Tijdens een rust telt hij af, met een knop om hem te verlengen of te verkorten en een om de volgende set te starten.

Als je een set beëindigt, toont zijn blad het aantal dat je deed en telt het af in de bevestigknop vanaf {{fact recording.setConfirmSeconds}}. Laat je het met rust, dan wordt het aantal bevestigd als het aftellen nul bereikt. Een tik op het blad stopt het aftellen, en de set wacht tot jij hem bevestigt.

{{gallery strength-live-workout resting}}

**{{label strength.focus.open}}** toont één set tegelijk in groot lettertype, met het aftellen van de rust en de getrainde spieren. De inklapknop in de hoek onderaan, of Terug, brengt je terug naar de volledige training met dezelfde set onderhanden.

{{gallery strength-focus set}}

{{gallery strength-focus rest}}

Op Android volgt een Garmin-horloge met het gegevensveld van Veloq de training met je mee. Het krijgt het plan als de training start en na elke wijziging die je op de telefoon maakt, en een druk op ronde op het horloge vinkt ook hier de set af. Een klein horlogeteken in de kop zegt of het horloge verbonden is, nog op het plan wacht of niet meer antwoordt. **{{label strength.watch.undo}}** neemt de laatste druk van het horloge terug en zet het horloge mee terug. Zonder horloge verandert er niets. Een set die het horloge te laat stuurt, telt toch: hij komt in de training, ook nadat je die op de telefoon hebt gestopt of afgerond, en een training die je hier weggooit, blijft {{fact recording.watchKeepDays}} dagen onzichtbaar bewaard voor het geval het horloge nog sets stuurt. Elke druk vindt de set waarvoor hij gemaakt is, ook als je hier intussen sets hebt toegevoegd of verwijderd. Verander je de herhalingen of het gewicht van dezelfde set op allebei, dan wint de laatste wijziging.

De kop toont de klok en de gedane sets. Komt er een hartslag binnen, dan toont hij ook de laatste meting naast een spoor van de laatste minuten.

{{gallery strength-live-header heart-rate}}

Tik op het horlogeteken om **{{label strength.watch.sheet.title}}** te openen. Het noemt het horloge, zegt hoe lang geleden Veloq er het laatst van hoorde, en zegt of het plan op het horloge staat of nog onderweg is. Is er iets mis, dan biedt een knop de oplossing, zoals het plan opnieuw sturen. Een rij onderaan opent de pagina van het Garmin-horloge.

{{gallery strength-watch-sheet plan-on-watch}}

{{gallery strength-watch-sheet plan-on-its-way}}

Pauzeer de lift op het horloge en de telefoon volgt. Het scherm maakt plaats voor **{{label strength.recorder.pausedOnWatch}}**, met hoe ver in de lift hij pauzeerde en je sets zoals ze stonden. **{{label strength.recorder.resumePaused}}** geeft de lift terug aan de telefoon. **{{label strength.recorder.finishPaused}}** gaat door naar het overzicht, dat de lift bij de pauze beëindigt. Wordt het horloge daarna stil, dan biedt Veloq aan de lift af te ronden op het moment van de pauze.

{{gallery strength-watch-paused paused}}

{{gallery strength-watch-paused offer}}

Een krachtsessie gepland voor vandaag, of voor een dag deze week? Zonder lopende lift staat hij bovenaan de startlijst van het horloge, direct na de lege lift, gemarkeerd als Vandaag of Elke dag. Start hem daar en de lift loopt vanuit de eigen sets van de vermelding, en beantwoordt de vermelding als je hem afrondt. Gooi de lift weg en de vermelding blijft open. Een vermelding die alleen woorden is heeft geen sets, dus die staat er niet in. Eentje die je sinds het versturen van de lijst hebt beantwoord of verwijderd start niets, en het horloge krijgt de lijst opnieuw.

De volgende training al op het horloge gestart terwijl de vorige nog op het afrondscherm stond? Geen probleem. Veloq slaat de gestopte training op onder de gewone naam, met elke afgevinkte set, en de nieuwe loopt door. Een gestopte training zonder afgevinkte set wordt apart gezet in plaats van opgeslagen.

Alles over de koppeling staat op één pagina: **{{label remoteLink.title}}**, dan **{{label garminWatch.title}}** onder **{{label remoteLink.groupWatches}}**. De bovenste kaart noemt het horloge, zegt waar de koppeling staat (verbonden, plan onderweg, plan op het horloge, buiten bereik) en biedt de volgende stap als die nodig is, zoals **{{label garminWatch.action.sendPlanAgain}}**. **{{label garminWatch.sections.title}}** somt op wat het horloge bevat en wat is gestuurd maar nog niet bevestigd. **{{label garminWatch.syncNow}}** stuurt de secties die het horloge mist en vraagt het wat het bevat. **{{label garminWatch.helpTitle}}** vouwt de installatiestappen, de installatiestatus van het liftscherm, een testknop en de recente activiteit van de koppeling weg.

Het Veloq-scherm wordt op het horloge toegevoegd, één keer per sport. De stappen staan bij [Het Garmin-horloge](../garmin-watch/).

Om het horloge te blijven horen met de telefoon op slot heeft Android apparaten in de buurt nodig voor Veloq. Zeg je nee, dan volgt het horloge nog steeds zolang Veloq op het scherm staat.

Rust staat uit tot je hem aanzet. Kies een standaard onder **{{label recording.settings}}**, of stel hem in voor één oefening. Als een rust eindigt krijg je een melding met de volgende set, op Android en iPhone, zodat je het scherm kunt verlaten. Op Android kan een melding te laat komen, omdat Veloq niet om exacte alarmen vraagt.

Vergeten op te slaan? Veloq regelt het. Een gestopte training slaat zichzelf {{fact recording.forgottenHours}} uur later op, of zodra de eigen kopie van je horloge binnen is. Een training die doorloopt zonder dat er {{fact recording.forgottenHours}} uur iets is afgevinkt, wordt gestopt bij het laatste wat je deed en slaat zichzelf {{fact recording.assumedSaveHours}} uur daarna op. Zolang het overzicht op het scherm staat, slaat niets zichzelf op, een naam die je daar typte is de naam die hij krijgt, en is de app dicht, dan gebeurt het allemaal bij de volgende keer openen. Elke wijziging wordt bewaard terwijl je hem maakt, dus de app sluiten verliest niets.

## Stangen en schijven

Onder **{{label recording.settings}}** is het scherm **{{label strength.equipment.title}}** waar je de stangen, schijven en vaste dumbbells en kettlebells opsomt die je hebt.

{{walk recording-equipment}}

Met die lijst toont de focusweergave welke schijven aan elke kant gaan. Hij gebruikt zo weinig mogelijk schijven, de zwaarste eerst. Een gewicht dat hij niet kan maken wordt gemeld met het dichtstbijzijnde eronder en erboven. Een halterlift krijgt de halterstang aangeboden vóór een EZ-stang. **{{label strength.equipment.share}}** en **{{label strength.equipment.import}}** verplaatsen de opstelling tussen telefoons.

## Opnemen met een horloge

Een lift kan op deze telefoon en op een horloge tegelijk worden opgenomen. De opname van de telefoon is de sessie die je hier deed, met zijn sets, herhalingen en rust. De opname van het horloge is het eigen bestand van het horloge, met de metingen die het horloge deed, en hij bereikt Veloq via welke verbonden bron hij ook kwam.

Als de twee minstens de helft van de kortste tegelijk liepen, maakt Veloq er één training van, zoals [welk cijfer wint](../../sources/advanced/which-figure-wins/) beschrijft. Zo niet, koppel ze dan zelf. Open de lift op deze telefoon, kies **{{label strength.pairWithWatch}}** en kies de opname van die dag. De sets van de telefoon vervangen dan de sets van het horloge op die ene training, en het bestand van de telefoon wordt naast dat van het horloge bewaard.

**{{label strength.unpair}}**, in de lijst **{{label activity.places.title}}** van de krachttraining, geeft beide terug zoals ze waren: de lift van de telefoon wordt opnieuw opgeslagen uit zijn eigen bestand, en de sets van het horloge komen terug.

Een met de hand gemaakt paar blijft gekoppeld door latere synchronisaties heen, en een scheiding blijft gescheiden. Veloq koppelt een gescheiden opname niet uit zichzelf opnieuw.

Een lift die je horloge volgde, wacht tot de kopie van het horloge via intervals.icu binnenkomt voordat het bestand van de telefoon wordt gestuurd. Komt de kopie, dan wordt er niets meer gestuurd voor de lift van de telefoon. Gaat er een dag voorbij zonder kopie, dan kijkt Veloq één keer naar die dag op intervals.icu. Een lift van dezelfde sessie daar blijft staan en er wordt niets gestuurd. Anders wordt de lift van de telefoon gestuurd onder de gekoppelde training, en elke latere ook, tot er weer een kopie van het horloge binnenkomt. Zolang hij wacht, staat in de lijst **{{label activity.places.title}}** van de lift „Wacht op de kopie van je horloge”. **Nu uploaden** slaat het wachten over. Een lift die geen horloge volgde, wordt meteen gestuurd.

Een horloge kan een set bevatten die je telefoon nooit hoorde, zoals een set na de laatste druk. Bevat zijn bestand afgeronde sets na elke set die de telefoon heeft, dan vraagt de pagina van de lift één keer: **{{label strength.watchQuestion.keep}}** of **{{label strength.watchQuestion.add}}**. Toevoegen zet elke set erin met zijn tijd en de herhalingen leeg, om in te vullen. Je antwoord wordt voor dat bestand bewaard, dus Veloq vraagt niet opnieuw, ook niet na ontkoppelen en weer koppelen.

## Afronden

Afronden toont de duur, de sets, het totale volume en de gemiddelde hartslag als die er is. Geef de sessie een naam.

Warming-upsets blijven buiten het opgeslagen bestand en de samenvatting. Laat je **Krachttraining-overzicht** aan staan in de opname-instellingen, dan wordt één regel per oefening in de beschrijving van de activiteit op intervals.icu geschreven, daarna je eigen notities.

Sessies worden geüpload volgens dezelfde regels als elke opname. Zie [je eerste activiteit](../your-first-activity/). Voor de rest, schijven en grenscijfers, zie [rust en schijven](../advanced/rest-and-plates/).

Nog niet klaar om terug te gaan naar de gestopte training? **{{label strength.recorder.startAnother}}** in het overzicht brengt je naar het startscherm, en starten vanaf daar slaat eerst de gestopte op. Zodra een andere training loopt, wordt teruggaan naar de oude geweigerd, met een regel die zegt waarom.

Een training die eindigde zonder afgevinkte set wordt niet opgeslagen. Een dag lang wacht hij op het startscherm als een regel met het tijdstip waarop hij begon, waar **{{label strength.recorder.untickedLog}}** het formulier opent met zijn lengte ingevuld en **{{label strength.recorder.untickedDiscard}}** hem verwijdert. Daarna is hij weg. Eentje met een hartslag of een afgevinkte warming-up blijft in je opnames en wordt nooit verwijderd zonder dat jij erom vraagt.
