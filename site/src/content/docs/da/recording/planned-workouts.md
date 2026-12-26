---
title: Planlagte træninger og ruter
description: At starte en træning fra din intervals.icu-kalender, hvordan trinnene kører, og hvordan du følger en gemt rute, mens du optager.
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

Hvis du planlægger din træning i intervals.icu, kan Veloq starte planen for dig. Et bibliotek uden kalender (kun filer, Garmin eller et sundhedsbibliotek) har ingen planlagte træninger at tilbyde, men din egen plan virker stadig. Hvordan du skriver den, står under [at planlægge din træning](../../fitness/planning/).

## At starte fra en plan

Åbn **{{label recording.startActivity}}**. Dagens planlagte træninger står dér. Tryk på **{{label recording.startWithPlan}}** ved siden af en, så bliver planen knyttet til. Optagelsen starter i træningens egen sport, medmindre du på den skærm har valgt en anden sport fra samme familie, cykling eller løb. Så **{{label activityTypes.VirtualRide}}** over en planlagt cykeltur beholder planen indendørs, og **{{label activityTypes.Treadmill}}** over et planlagt løb gør det samme. Ethvert andet valg, eller intet, lader træningens sport være, og en sport, der kun er standarden, ændrer aldrig en plan.

{{walk feed-record}}

Veloq kopierer planen, når du starter. Ændrer du træningen i intervals.icu midtvejs, beholder optagelsen den kopi, den begyndte med. Den færdige aktivitet bliver parret med kalenderbegivenheden, når den uploades.

## At starte fra en linje i din ugeplan

En ny løbe-, cykel- eller svømmelinje kan få trin fra **{{label weekPlan.buildSteps}}**, før den gemmes. Ændrer du trinene i en gemt træning, viser Veloq de kommende poster, der har en kopi af den, med en kontakt hver. Slå dem til, der skal have ændringen, og tryk anvend. Én Fortryd sætter dem tilbage. Kopier, du siden har redigeret, og dage, der allerede er gået, vises ikke.

Træningerne og løbene i din egen ugeplan for i dag, og dem, der ikke ligger på nogen dag, står under kalenderens træninger med den samme **{{label recording.startWithPlan}}**. En note, tid væk eller et mål er noget at læse, ikke at starte, så de kan aldrig startes. En kopieret træning starter fra sine sæt, og enhver anden linje starter en almindelig optagelse af sin sport eller af den sport, du valgte fra samme familie, som ovenfor. Når du gemmer, bliver aktiviteten knyttet til linjen, og en linje, der allerede er optaget fra, tilbydes ikke igen. Kasserer du optagelsen, forbliver linjen, som den var. Linjen bliver i Veloq, medmindre du slår **{{label planExchange.switch}}** til på siden **{{label planReminder.pageTitle}}**. Med den slået til sendes linjen med sin dag, sport, ord, tid, distance, trin og note, og parringen kan også sendes. Med den slået fra følger kun en kalendertrænings nummer med uploaden, som før. Se [udveksling af planer](../../sources/exchanging-plans/).

En linje med en styrketræning har sin egen kopi af den, taget da du satte træningen på linjen, og starter fra den kopi, så en senere ændring eller sletning af den gemte træning aldrig rører en linje, der allerede er planlagt.

## At vælge den post, en optagelse besvarer

Gennemgangen af en optagelse har en række **{{label recording.plan.row}}**, når optagelsen kom fra en post, eller ugen rummer en åben. Den viser posten eller **{{label recording.plan.choose}}**. Tryk på den for at vælge en anden åben post i ugen, din egen eller fra kalenderen, eller **{{label recording.plan.none}}**. Den spørger aldrig og holder aldrig Gem tilbage. Valget gemmes i Veloq med det samme, uden net, så posten står som udført med det samme. Kalendertræningens nummer går kun med uploaden til intervals.icu, når den post, der besvares, er den træning, du startede fra. Ethvert andet valg, eller intet, sender intet nummer. Intet efter en start fra en post lader aktiviteten stå uden plan, så kalenderens egen parring ikke bringer den tilbage.

### Trin i en linje

Når ordene i en linje kan læses som trin for dens sport, for eksempel `4x8min hard, 2min easy`, viser arket trinnene med deres tider og distancer under teksten, ved siden af **Følg disse trin**. Kontakten er slået fra for en ny linje. Når den er slået til, kører en optagelse startet fra linjen de trin ligesom en kalendertræning. En linje, hvis ord ikke kan læses som trin, en gemt styrketræning og en sport uden aflæsning forbliver tekst og viser hverken listen eller kontakten. Ændrer du ordene, så de læses anderledes, bliver kontakten slået fra igen.

Et mål i ordene bliver trinnets mål. Så `4x8min @ 95-100%, 2min easy` på en cykeltræning følger fire trin på 8 minutter ved 95 til 100 % af FTP, og optagelsen viser trinbjælken. Veloq læser `% FTP`, watt, en effektzone, `% LTHR`, `% maks. puls`, bpm, en pulszone og et tempo som `4:30/km`. En procent eller zone uden et navngivet mål er effekt, og kun på en cykeltræning. En procent regnes om til watt eller bpm ud fra den tærskel, der er gemt for sporten. Er der ingen gemt, står procenten alene. Ord, der nævner to mål, eller et mål Veloq ikke kan placere, forbliver ord. <!-- figure: an example of a line's words, not a stored figure -->

## Sådan kører trinnene

- Et tidstrin tæller ned på bevægelsesuret, så en pause æder ikke af det.
- Et trin sat efter distance slutter, når du har tilbagelagt den.
- Et trin med ingen af delene venter, til du trykker på **{{label recording.workoutNext}}**. Guiden siger **{{label recording.workoutPressNext}}** ved siden af trinnet og viser ingen nedtælling.
- En rampe viser det mål, du har nået, så halvvejs gennem en rampe fra 100 til 200 W viser guiden 150 W.
- Et mål vises, som planen skrev det, og for effekt og puls står det rigtige tal ud fra din tærskel ved siden af, for eksempel `75% FTP (180 W)`. Et tempomål står, som det er skrevet.

Når du gemmer, beholder Veloq, hvornår hvert trin begyndte og sluttede, sammen med aktiviteten, og dens diagramfane viser dem under **{{label activityDetail.planSteps.title}}**. Se [inde i en aktivitet](../../activities-and-the-map/inside-an-activity/). En beskæring i gennemgangen flytter trinnene med, som den flytter omgangene, og et trin, der blev beskåret helt væk, er væk. Et trin, du aldrig nåede, bliver i listen som **{{label activityDetail.planSteps.notReached}}**. En meget lang plan beholder sine trin uden deres ord, og en, der er for lang selv da, beholder ingen. Aktiviteten bliver gemt i begge tilfælde.

Et trinskift vises på optagelsesskærmen. Låseskærmen viser det aktuelle trin, dets mål og den tid eller distance, der er tilbage, som `Step 3 of 8 · 250–270 W · 2:40 left`: på Android i notifikationen, på en iPhone i Live Activity. Et trin sat efter hverken tid eller distance siger, at det venter på dig. Et trinskift bliver ikke sagt højt. Hvert trin, der slutter, lukker en omgang ved sin egen grænse, så omgangene passer til planen. Din telefon vibrerer kun én gang ved hvert skift, når du slår Vibrate at each step til på siden Training plan, som er slået fra, til du gør det.

## At dele trinnene som en træningsfil

Åbn en gemt linje i din ugeplan, der læses som trin, og **{{label weekPlan.shareFit}}** sender dem som en FIT-træningsfil, som en app eller enhed, der læser træningsfiler, kan åbne. Procenter af en tærskel regnes om til watt eller slag i minuttet ud fra dine gemte tærskler. Et mål, filen ikke kan rumme, udelades, og arket siger over knappen, hvilket trin mistede hvad: en rampe beholdes som sit interval, et interval af zoner som sin første zone, en procent uden gemt tærskel droppes, og noter ud over feltet skæres af. Redigér linjen og gem den, før du deler, da filen laves ud fra den gemte linje.

## At give en aktivitet til en post bagefter

Åbn postens dag fra Plan-skærmen. En træning eller et løb i dag eller en tidligere dag uden aktivitet viser **{{label weekPlan.chooseActivity}}**. Tryk på den og vælg fra listen. Aktiviteterne fra postens egen dag kommer først, så de nærmeste dage, og pilene bladrer listen en uge. Intet bliver valgt for dig. Ét tryk på en række giver aktiviteten til posten og lukker listen.

En aktivitet, der allerede ligger på en anden post, siger det på sin række, og at tage den flytter den: beskeden nævner den post, den kom fra. Når en post har en aktivitet, tilbyder dens menu **{{label weekPlan.changeActivity}}**, **{{label weekPlan.addAnotherActivity}}** og **{{label weekPlan.removeActivity}}**, hver én ændring med én Fortryd. At fjerne en aktivitet, som intervals.icu parrede, lader den stå uden plan, så næste synkronisering ikke bringer den tilbage. En parring lavet af intervals.icu siger **{{label weekPlan.pairedOnSource}}**. Det virker ens på dine egne poster og på træninger og løb modtaget fra kalenderen, og intet sendes til intervals.icu. En aktivitet på en anden dag bliver på sin egen dag. Kun posten viser den som udført.

## At vælge posten fra aktiviteten

En aktivitet, der besvarer en planpost, viser en række **{{label weekPlan.planRow}}** under sine labels, med postens navn og dag. Tryk på den for at åbne den dag. Uden en post tegner siden intet og foreslår intet.

Aktivitetens menu har **{{label weekPlan.addToPlan}}**, eller **{{label weekPlan.changePlanEntry}}**, når den har en post. Listen viser ugens poster med aktivitetens egen dag først, og pilene bladrer ugen. En post, der allerede har en aktivitet, siger det, og denne bliver lagt ved siden af. Nederst tager **{{label weekPlan.newFromActivity}}** aktivitetens dag, sport og navn og lader den planlagte tid og distance stå tom. **{{label weekPlan.notInPlan}}** vises kun, når aktiviteten har en post. Hvert valg er én ændring med én Fortryd.

## En planlagt styrketræning

En planlagt styrketræning bliver læst linje for linje. En linje som `Squat 3x10 40 kg rest 90s` bliver til en øvelse med tre sæt på ti, fyrre kilo og 90 sekunders hvile. Et interval som `3x8-12` planlægger det laveste tal. En linje, Veloq ikke kan læse, bliver gemt som en note, så intet går tabt. [Styrketræning](../strength-workouts/) fortæller, hvordan træningen optages.

Gennemgangen af en styrketræning har den samme række **{{label recording.plan.row}}** under sit navn. Valget gemmes sammen med træningen, så en træning, der gemmer sig selv, efter en ny start eller en lang ventetid, besvarer den post, du valgte dér.

## At følge en gemt rute

På optagelsesskærmen kan du trykke på en rutelinje på kortet eller vælge **{{label recording.routeOverlay.title}}**. Veloq tilbyder dine egne gemte ruter for den sport, der starter tæt på dig, og derefter **{{label recording.routeOverlay.allRoutes}}**. Intet bliver fulgt, før du vælger en, og en strækning kan ikke følges.

Mens du følger, viser skærmen den resterende distance. Næste sving vises i god tid, og hvis du kommer væk fra ruten, vises det med det samme, med én vibration på Android. Svingvejledningen bliver på skærmen. [At følge en rute](../../routes-and-sections/following-a-route/) har reglerne for på, af og tilbage.
