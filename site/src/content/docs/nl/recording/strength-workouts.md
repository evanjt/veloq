---
title: Krachttrainingen
description: Een krachtsessie set voor set opnemen, rusten tussen sets, je stangen en schijven instellen en trainingen erin en eruit krijgen.
sidebar:
  order: 5
translatedFrom: 099bd9ace69dfd4ab3f051a6d2d3a36eae8e8f76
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
  - says: A stopped workout left on its review is saved when the watch starts the next one, and one with no set ticked is put aside instead.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/strength/live.rs#start_live_strength_session_with
  - says: A stopped workout saves itself a while after its stop, or once the watch's copy is stored, and one left running is stopped at the last thing done and saved later, never while its review is on screen.
    proof: modules/veloqrs/rust/veloqrs/src/strength/recording.rs#settle_due_lift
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
---

Een krachtsessie wordt set voor set opgenomen, niet als klok en kaart. Veloq bewaart het gewicht, de herhalingen en de rust van elke set, en een hartslag als er een sensor is gekoppeld.

## Starten

Open **{{label recording.startActivity}}**, kies Krachttraining en start hem. Het startscherm biedt:

- **{{label strength.recorder.startEmpty}}**.
- **{{label recording.startWithPlan}}**, als je kalender voor vandaag een krachttraining heeft.
- **{{label strength.recorder.logPast}}**, een formulier voor een sessie die je niet live hebt opgenomen.
- **{{label strength.recorder.import}}**, voor een trainingsbestand.
- Een lijst van je recente trainingen, om opnieuw te starten. Twee sessies met dezelfde oefeningen tellen als één item.
- **{{label strength.recorder.savedWorkouts}}** en **{{label strength.recorder.removedWorkouts}}**, die je kunt terugzetten. Een opgeslagen training kan vanaf de telefoon worden gestart en gedeeld. Hernoemen of verwijderen gebeurt in de gekoppelde browser, niet op de telefoon.

{{gallery strength-start history}}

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

Op Android volgt een Garmin-horloge met het gegevensveld van Veloq de training met je mee. Het krijgt het plan als de training start en na elke wijziging die je op de telefoon maakt, en een druk op ronde op het horloge vinkt ook hier de set af. Een klein horlogeteken in de kop zegt of het horloge verbonden is, nog op het plan wacht of niet meer antwoordt. **{{label strength.watch.undo}}** neemt de laatste druk van het horloge terug en zet het horloge mee terug. Zonder horloge verandert er niets. Een set die het horloge te laat stuurt, telt toch: hij komt in de training, ook nadat je die op de telefoon hebt gestopt of afgerond, en een training die je hier weggooit, blijft {{fact recording.watchKeepDays}} dagen onzichtbaar bewaard voor het geval het horloge nog sets stuurt.

De volgende training al op het horloge gestart terwijl de vorige nog op het afrondscherm stond? Geen probleem. Veloq slaat de gestopte training op onder de gewone naam, met elke afgevinkte set, en de nieuwe loopt door. Een gestopte training zonder afgevinkte set wordt apart gezet in plaats van opgeslagen.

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

De lift van de telefoon wordt naar intervals.icu gestuurd zoals elke opname. Heeft intervals.icu de kopie van het horloge al, dan wordt er niets meer gestuurd voor de lift van de telefoon. Anders wordt de lift gestuurd onder de gekoppelde training.

## Afronden

Afronden toont de duur, de sets, het totale volume en de gemiddelde hartslag als die er is. Geef de sessie een naam.

Warming-upsets blijven buiten het opgeslagen bestand en de samenvatting. Laat je **Krachttraining-overzicht** aan staan in de opname-instellingen, dan wordt één regel per oefening in de beschrijving van de activiteit op intervals.icu geschreven, daarna je eigen notities.

Sessies worden geüpload volgens dezelfde regels als elke opname. Zie [je eerste activiteit](../your-first-activity/). Voor de rest, schijven en grenscijfers, zie [rust en schijven](../advanced/rest-and-plates/).
