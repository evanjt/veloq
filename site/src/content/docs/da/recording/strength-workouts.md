---
title: Styrketræning
description: At optage et løftepas sæt for sæt, at hvile mellem sæt, at sætte stænger og skiver op og at få træninger ind og ud.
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

En styrketræning bliver optaget sæt for sæt, ikke som et ur og et kort. Veloq gemmer vægt, gentagelser og hvile for hvert sæt, og en puls, hvis en sensor er parret.

## At starte

Åbn **{{label recording.startActivity}}**, vælg Weight Training og start den. Startskærmen tilbyder:

- **{{label strength.recorder.startEmpty}}**.
- **{{label strength.build.title}}**, som gemmer en træning uden at starte en. Se nedenfor.
- **{{label recording.startWithPlan}}**, når din kalender har en styrketræning for i dag.
- **{{label strength.recorder.logPast}}**, en formular til en træning, du ikke optog live.
- **{{label strength.recorder.import}}**, til en træningsfil.
- En liste over dine seneste træninger, så du kan starte dem igen. To træninger med de samme øvelser tæller som én post.
- **{{label strength.recorder.savedWorkouts}}** og **{{label strength.recorder.removedWorkouts}}**, som du kan gendanne. En gemt træning kan startes og deles fra telefonen. At omdøbe eller slette en gøres i den forbundne browser, ikke på telefonen.

{{gallery strength-start history}}

## At bygge en træning

**{{label strength.build.title}}** viser dine øvelser i rækkefølge. Hver øvelse har sine sæt, og et tryk på et sæt åbner dets gentagelser eller tid, vægt og opvarmning på et tastatur. **{{label strength.recorder.addExercise}}** åbner øvelsesvælgeren. To knapper flytter en øvelse op eller ned, og **{{label strength.recorder.groupWithNext}}** gør den til en gruppe med den næste. Hvilen efter en øvelse, eller efter dens gruppe, har sin egen stepper. Intet kræver et træk.

Hvert sæt, du bygger, er et planlagt sæt. Intet er udført, før du gør det. En gemt træning skal have et navn, og den står under **{{label strength.recorder.savedWorkouts}}**.

Samme side åbner fra en planpost på en Weight Training-dag: **{{label weekPlan.buildWorkout}}** bygger postens egen kopi, og **{{label strength.build.saveForReuse}}** beholder den også som en gemt træning. At ændre en gemt træning senere ændrer aldrig en post, der blev bygget ud fra den. Postens tid står tom, medmindre du skriver den, da Veloq ikke regner en ud fra sættene.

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

På Android følger et Garmin-ur med Veloqs datafelt træningen sammen med dig. Det får planen, når træningen starter og efter hver ændring, du laver på telefonen, og et tryk på omgang på uret afkrydser også sættet her. Et lille urmærke i overskriften siger, om uret er forbundet, stadig venter på planen eller ikke svarer længere. **{{label strength.watch.undo}}** tager det seneste tryk fra uret tilbage og flytter uret tilbage med det. Uden ur ændrer intet sig. Et sæt, som uret sender sent, tæller stadig: det lander i træningen, selv efter du har stoppet eller afsluttet den på telefonen, og en træning, du kasserer her, bliver holdt ude af syne i {{fact recording.watchKeepDays}} dage, hvis uret skulle have mere at sige. Hvert tryk finder det sæt, det blev lavet til, også hvis du har tilføjet eller fjernet sæt her undervejs. Ændrer du det samme sæts gentagelser eller vægt begge steder, vinder den senere ændring.

Headeren rummer uret og de udførte sæt. Kommer der en puls ind, viser den også den seneste måling ved siden af et spor af de sidste par minutter.

{{gallery strength-live-header heart-rate}}

Tryk på urmærket for at åbne **{{label strength.watch.sheet.title}}**. Det navngiver uret, siger, hvor længe siden Veloq sidst hørte fra det, og siger, om planen er på uret eller stadig på vej. Når noget er galt, tilbyder en knap løsningen, som at sende planen igen. En række nederst åbner Garmin-urets side.

{{gallery strength-watch-sheet plan-on-watch}}

{{gallery strength-watch-sheet plan-on-its-way}}

Pausér løftet på uret, og telefonen følger med. Skærmen viger for **{{label strength.recorder.pausedOnWatch}}**, med hvor langt inde i løftet det blev sat på pause, og dine sæt, som de stod. **{{label strength.recorder.resumePaused}}** giver løftet tilbage til telefonen. **{{label strength.recorder.finishPaused}}** går videre til gennemgangen, som slutter løftet ved pausen. Bliver uret så stille, tilbyder Veloq at afslutte løftet på det tidspunkt, det blev sat på pause.

{{gallery strength-watch-paused paused}}

{{gallery strength-watch-paused offer}}

Har du planlagt en styrketræning for i dag eller en vilkårlig dag i denne uge? Uden et løft i gang står den øverst på urets startliste, lige efter det tomme løft, mærket I dag eller En vilkårlig dag. Start den dér, og løftet kører fra postens egne sæt og besvarer posten, når du afslutter det. Kasserer du løftet, forbliver posten åben. En post, der kun er ord, har ingen sæt og står ikke på listen. En, du har besvaret eller slettet, siden listen gik ud, starter intet, og uret får listen igen.

Startede du den næste træning på uret, mens den sidste stod på sin gennemgang? Ingen skade sket. Veloq gemmer den stoppede træning under dens sædvanlige navn, med hvert sæt, du afkrydsede, og den nye fortsætter. En stoppet træning uden afkrydsede sæt bliver lagt til side i stedet for at blive gemt.

Alt om forbindelsen ligger på én side: **{{label remoteLink.title}}**, så **{{label garminWatch.title}}** under **{{label remoteLink.groupWatches}}**. Det øverste kort navngiver uret, siger, hvor forbindelsen står (forbundet, plan på vej, plan på uret, uden for rækkevidde) og tilbyder det næste skridt, når der er brug for et, som **{{label garminWatch.action.sendPlanAgain}}**. **{{label garminWatch.sections.title}}** viser, hvad uret rummer, og hvad der er sendt, men ikke bekræftet endnu. **{{label garminWatch.syncNow}}** sender de strækninger, uret mangler, og spørger det, hvad det rummer. **{{label garminWatch.helpTitle}}** folder opsætningstrinnene, løftskærmens installationstilstand, en testknap og forbindelsens seneste aktivitet væk.

Veloq-skærmen tilføjes på uret, én gang for hver sport. Trinnene står under [Garmin-uret](../garmin-watch/).

For at høre uret, mens telefonen er låst, skal Android have tilladelse til enheder i nærheden til Veloq. Siger du nej, følger uret stadig med, mens Veloq er på skærmen.

Hvile er slået fra, til du slår den til. Vælg en standard under **{{label recording.settings}}**, eller sæt den for én øvelse. Når en hvile slutter, får du en notifikation med næste sæt, på Android og iPhone, så du kan forlade skærmen. På Android kan en notifikation komme sent, fordi Veloq ikke beder om præcise alarmer.

Glemt at gemme? Veloq har styr på det. En træning, du stoppede, gemmer sig selv {{fact recording.forgottenHours}} timer senere, eller så snart dit urs egen kopi af den når frem. En, der blev ladt køre uden noget afkrydset i {{fact recording.forgottenHours}} timer, bliver stoppet ved det sidste, du gjorde, og gemmer sig selv {{fact recording.assumedSaveHours}} timer efter det. Intet gemmer sig selv, mens dets gennemgang er på skærmen, et navn, du skrev dér, er det, den får, den planpost, du valgte dér, er den, den besvarer, og med appen lukket sker det hele næste gang, du åbner den. Hver ændring bliver gemt, mens du laver den, så du mister intet ved at lukke appen.

## Stænger og skiver

Under **{{label recording.settings}}** er skærmen **{{label strength.equipment.title}}** stedet, hvor du lister de stænger, skiver og faste håndvægte og kettlebells, du har.

{{walk recording-equipment}}

Når de er listet, viser fokusvisningen, hvilke skiver der skal på hver side. Den bruger færrest skiver og derefter de tungeste først. En vægt, den ikke kan lave, bliver meldt med den nærmeste under og over. Et stangløft tilbydes stangen før en EZ-stang. **{{label strength.equipment.share}}** og **{{label strength.equipment.import}}** flytter opsætningen mellem telefoner.

## At optage med et ur

Et løft kan optages på denne telefon og på et ur på samme tid. Telefonens optagelse er den træning, du kørte her, med sine sæt, gentagelser og hvile. Urets optagelse er urets egen fil med de målinger, uret tog, og den når Veloq fra den forbundne kilde, den kom ad.

Når de to kører samtidig i mindst halvdelen af den kortestes længde, gør Veloq dem til én træning, som [hvilket tal vinder](../../sources/advanced/which-figure-wins/) beskriver. Når det ikke sker, parrer du dem selv. Åbn løftet på denne telefon, vælg **{{label strength.pairWithWatch}}**, og vælg dagens optagelse. Telefonens sæt erstatter så urets sæt på den ene træning, og telefonens fil bliver gemt ved siden af urets.

**{{label strength.unpair}}**, i løftets liste **{{label activity.places.title}}**, giver begge tilbage, som de var: telefonens løft bliver gemt igen fra sin egen fil, og urets sæt kommer tilbage.

Et par lavet i hånden forbliver parret gennem senere synkroniseringer, og en adskillelse forbliver adskilt. Veloq parrer ikke en adskilt optagelse igen af sig selv.

Et løft, dit ur fulgte, venter på, at urets kopi når frem via intervals.icu, før telefonens fil bliver sendt. Når kopien kommer, sendes intet mere for telefonens løft. Går der et døgn uden, kigger Veloq én gang på den dag på intervals.icu. Et løft fra samme session dér bliver beholdt, og intet sendes. Ellers sendes telefonens løft under den parrede træning, og det samme gælder hvert senere løft, indtil en urkopi igen kommer. Mens det venter, står der „Venter på urets kopi“ i løftets **{{label activity.places.title}}**-liste. **Upload nu** springer ventetiden over. Et løft, intet ur fulgte, sendes med det samme.

Uret kan rumme et sæt, din telefon aldrig hørte, som et, der blev lavet efter det sidste tryk. Når dets fil har afsluttede sæt efter hvert sæt, telefonen har, spørger løftets side én gang: **{{label strength.watchQuestion.keep}}** eller **{{label strength.watchQuestion.add}}**. At tilføje lægger hvert sæt ind med sin tid og tomme gentagelser, så du kan udfylde dem. Dit svar bliver gemt for den fil, så Veloq ikke spørger igen, heller ikke efter en afparring og en parring.

## At afslutte

Afslut viser varighed, sæt, samlet volumen og gennemsnitspuls, hvis der er en. Giv træningen et navn.

Er du ikke klar til at gå tilbage til den stoppede træning? **{{label strength.recorder.startAnother}}** på gennemgangen fører dig til startskærmen, og en start derfra gemmer den stoppede først. Når en anden træning kører, afvises det at gå tilbage til den gamle, med en linje om hvorfor.

En træning, der sluttede uden et afkrydset sæt, bliver ikke gemt. I en dag venter den på startskærmen som en linje med det tidspunkt, den begyndte, hvor **{{label strength.recorder.untickedLog}}** åbner formularen med dens længde udfyldt, og **{{label strength.recorder.untickedDiscard}}** fjerner den. Derefter er den væk. En med en puls eller et afkrydset opvarmningssæt bliver i dine optagelser og fjernes aldrig uden, at du beder om det.

Opvarmningssæt bliver holdt ude af den gemte fil og oversigten. Hvis du lader **Styrkeoversigt** stå til i optagelsesindstillingerne, bliver der skrevet én linje pr. øvelse i aktivitetens beskrivelse på intervals.icu, derefter dine egne noter.

Træninger uploades efter de samme regler som enhver optagelse. Se [din første aktivitet](../your-first-activity/). For hvile, skiver og grænser, se [hvile og skiver](../advanced/rest-and-plates/).
