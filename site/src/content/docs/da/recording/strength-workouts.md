---
title: Styrketræning
description: At optage et løftepas sæt for sæt, at hvile mellem sæt, at sætte stænger og skiver op og at få træninger ind og ud.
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

En styrketræning bliver optaget sæt for sæt, ikke som et ur og et kort. Veloq gemmer vægt, gentagelser og hvile for hvert sæt, og en puls, hvis en sensor er parret.

## At starte

Åbn **{{label recording.startActivity}}**, vælg Weight Training og start den. Startskærmen tilbyder:

- **{{label strength.recorder.startEmpty}}**.
- **{{label recording.startWithPlan}}**, når din kalender har en styrketræning for i dag.
- **{{label strength.recorder.logPast}}**, en formular til en træning, du ikke optog live.
- **{{label strength.recorder.import}}**, til en træningsfil.
- En liste over dine seneste træninger, så du kan starte dem igen. To træninger med de samme øvelser tæller som én post.
- **{{label strength.recorder.savedWorkouts}}** og **{{label strength.recorder.removedWorkouts}}**, som du kan gendanne. En gemt træning kan startes og deles fra telefonen. At omdøbe eller slette en gøres i den forbundne browser, ikke på telefonen.

{{gallery strength-start history}}

## Under træningen

Hver øvelse har en række for hvert sæt: vægten, gentagelserne og et flueben. Tryk på et tal for at skrive det, og tryk på fluebenet, når sættet er færdigt. En ændring i et sæt føres ned til de sæt under det, der havde samme værdi. Menuen på et sæt markerer det som opvarmning, som venstre eller højre side eller tager det næste. Menuen på en øvelse sætter dens hvile, fjerner den eller grupperer den med den over eller under.

To øvelser i gruppe er et **{{label strength.recorder.superset}}**, og tre eller flere er en **{{label strength.recorder.circuit}}**. De skifter sæt for sæt, og hvilen venter til slutningen af runden.

En øvelse, du tilføjer, henter sættene fra den seneste træning, der havde den, mærket med hvor længe siden, så du starter fra det, du gjorde. Et løft, der er nyt for dig, starter med ét tomt sæt.

{{gallery strength-live-workout mid-set}}

Bjælken nederst navngiver det sæt, du er i gang med. Under en hvile tæller den ned, med en knap til at gøre den længere eller kortere og en til at starte næste sæt.

Når du afslutter et sæt, viser dets ark det antal, du nåede, og tæller ned i sin bekræft-knap fra {{fact recording.setConfirmSeconds}}. Lader du det være, bliver antallet bekræftet, når nedtællingen når nul. Et tryk på arket stopper nedtællingen, og sættet venter på, at du bekræfter det.

{{gallery strength-live-workout resting}}

**{{label strength.focus.open}}** viser ét sæt ad gangen med stor skrift, med hvilenedtællingen og de muskler, der arbejdes på. Dens skjul-knap i det nederste hjørne, eller Tilbage, fører dig tilbage til hele træningen med det samme sæt i gang.

{{gallery strength-focus set}}

{{gallery strength-focus rest}}

På Android følger et Garmin-ur med Veloqs datafelt træningen sammen med dig. Det får planen, når træningen starter og efter hver ændring, du laver på telefonen, og et tryk på omgang på uret afkrydser også sættet her. Et lille urmærke i overskriften siger, om uret er forbundet, stadig venter på planen eller ikke svarer længere. **{{label strength.watch.undo}}** tager det seneste tryk fra uret tilbage og flytter uret tilbage med det. Uden ur ændrer intet sig. Et sæt, som uret sender sent, tæller stadig: det lander i træningen, selv efter du har stoppet eller afsluttet den på telefonen, og en træning, du kasserer her, bliver holdt ude af syne i {{fact recording.watchKeepDays}} dage, hvis uret skulle have mere at sige.

For at høre uret, mens telefonen er låst, skal Android have tilladelse til enheder i nærheden til Veloq. Siger du nej, følger uret stadig med, mens Veloq er på skærmen.

Hvile er slået fra, til du slår den til. Vælg en standard under **{{label recording.settings}}**, eller sæt den for én øvelse. Når en hvile slutter, får du en notifikation med næste sæt, på Android og iPhone, så du kan forlade skærmen. På Android kan en notifikation komme sent, fordi Veloq ikke beder om præcise alarmer.

Hvis du glemmer at afslutte, spørger Veloq efter {{fact recording.forgottenHours}} timer uden noget afkrydset, om træningen skal afsluttes fra det tidspunkt, du sidst gjorde noget. Hver ændring bliver gemt, mens du laver den, så du mister intet ved at lukke appen.

## Stænger og skiver

Under **{{label recording.settings}}** er skærmen **{{label strength.equipment.title}}** stedet, hvor du lister de stænger, skiver og faste håndvægte og kettlebells, du har.

{{walk recording-equipment}}

Når de er listet, viser fokusvisningen, hvilke skiver der skal på hver side. Den bruger færrest skiver og derefter de tungeste først. En vægt, den ikke kan lave, bliver meldt med den nærmeste under og over. Et stangløft tilbydes stangen før en EZ-stang. **{{label strength.equipment.share}}** og **{{label strength.equipment.import}}** flytter opsætningen mellem telefoner.

## At optage med et ur

Et løft kan optages på denne telefon og på et ur på samme tid. Telefonens optagelse er den træning, du kørte her, med sine sæt, gentagelser og hvile. Urets optagelse er urets egen fil med de målinger, uret tog, og den når Veloq fra den forbundne kilde, den kom ad.

Når de to kører samtidig i mindst halvdelen af den kortestes længde, gør Veloq dem til én træning, som [hvilket tal vinder](../../sources/advanced/which-figure-wins/) beskriver. Når det ikke sker, parrer du dem selv. Åbn løftet på denne telefon, vælg **{{label strength.pairWithWatch}}**, og vælg dagens optagelse. Telefonens sæt erstatter så urets sæt på den ene træning, og telefonens fil bliver gemt ved siden af urets.

**{{label strength.unpair}}**, i løftets liste **{{label activity.places.title}}**, giver begge tilbage, som de var: telefonens løft bliver gemt igen fra sin egen fil, og urets sæt kommer tilbage.

Et par lavet i hånden forbliver parret gennem senere synkroniseringer, og en adskillelse forbliver adskilt. Veloq parrer ikke en adskilt optagelse igen af sig selv.

Telefonens løft bliver sendt til intervals.icu som enhver optagelse. Hvis intervals.icu allerede har urets kopi, sendes intet mere for telefonens løft. Ellers bliver løftet sendt under den parrede træning.

## At afslutte

Afslut viser varighed, sæt, samlet volumen og gennemsnitspuls, hvis der er en. Giv træningen et navn.

Opvarmningssæt bliver holdt ude af den gemte fil og oversigten. Hvis du lader **Styrkeoversigt** stå til i optagelsesindstillingerne, bliver der skrevet én linje pr. øvelse i aktivitetens beskrivelse på intervals.icu, derefter dine egne noter.

Træninger uploades efter de samme regler som enhver optagelse. Se [din første aktivitet](../your-first-activity/). For hvile, skiver og grænser, se [hvile og skiver](../advanced/rest-and-plates/).
