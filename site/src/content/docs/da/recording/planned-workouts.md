---
title: Planlagte træninger og ruter
description: At starte en træning fra din intervals.icu-kalender, hvordan trinnene kører, og hvordan du følger en gemt rute, mens du optager.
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
    proof: src/app/sheets/plan-line.tsx
  - says: A target typed in a line's steps, such as 95-100% on a ride, becomes the step's target, converted by the threshold stored for the sport, and with none stored the percentage stands alone.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/plan_steps.rs
  - says: An activity saved from a line is joined to it, and the line's key is never sent with the upload.
    proof: src/features/recording/lib/saveReviewedRecording.ts
  - says: A planned strength line such as a lift with sets, reps and weight is read into an exercise, and a line that cannot be read becomes a note.
    proof: modules/veloqrs/rust/veloqrs/src/strength/plan_line.rs
  - says: Routes offered to follow are the athlete's own saved routes for the sport that start near the phone.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/nearby_routes.rs
  - says: A section cannot be followed, only a route.
    proof: src/features/recording/hooks/useNearbyRouteOverlay.ts
---

Hvis du planlægger din træning i intervals.icu, kan Veloq starte planen for dig. Et bibliotek uden kalender (kun filer, Garmin eller et sundhedsbibliotek) har ingen planlagte træninger at tilbyde.

## At starte fra en plan

Åbn **{{label recording.startActivity}}**. Dagens planlagte træninger står dér. Tryk på **{{label recording.startWithPlan}}** ved siden af en, så bliver planen knyttet til. Optagelsen starter i træningens egen sport, medmindre du på den skærm har valgt en anden sport fra samme familie, cykling eller løb. Så **{{label activityTypes.VirtualRide}}** over en planlagt cykeltur beholder planen indendørs, og **{{label activityTypes.Treadmill}}** over et planlagt løb gør det samme. Ethvert andet valg, eller intet, lader træningens sport være, og en sport, der kun er standarden, ændrer aldrig en plan.

{{walk feed-record}}

Veloq kopierer planen, når du starter. Ændrer du træningen i intervals.icu midtvejs, beholder optagelsen den kopi, den begyndte med. Den færdige aktivitet bliver parret med kalenderbegivenheden, når den uploades.

## At starte fra en linje i din ugeplan

Træningerne og løbene i din egen ugeplan for i dag, og dem, der ikke ligger på nogen dag, står under kalenderens træninger med den samme **{{label recording.startWithPlan}}**. En note, tid væk eller et mål er noget at læse, ikke at starte, så de kan aldrig startes. En gemt styrketræning eller en kopieret træning starter fra sine sæt, og enhver anden linje starter en almindelig optagelse af sin sport eller af den sport, du valgte fra samme familie, som ovenfor. Når du gemmer, bliver aktiviteten knyttet til linjen, og en linje, der allerede er optaget fra, tilbydes ikke igen. Kasserer du optagelsen, forbliver linjen, som den var. Linjen sendes aldrig til intervals.icu: kun en kalendertræning bliver parret med uploaden.

### Trin i en linje

Når ordene i en linje kan læses som trin for dens sport, for eksempel `4x8min hard, 2min easy`, viser arket trinnene med deres tider og distancer under teksten, ved siden af **Følg disse trin**. Kontakten er slået fra for en ny linje. Når den er slået til, kører en optagelse startet fra linjen de trin ligesom en kalendertræning. En linje, hvis ord ikke kan læses som trin, en gemt styrketræning og en sport uden aflæsning forbliver tekst og viser hverken listen eller kontakten. Ændrer du ordene, så de læses anderledes, bliver kontakten slået fra igen.

Et mål i ordene bliver trinnets mål. Så `4x8min @ 95-100%, 2min easy` på en cykeltur følger fire trin på 8 minutter ved 95 til 100 % af FTP, og optagelsen viser trinbjælken. Veloq læser `% FTP`, watt, en effektzone, `% LTHR`, `% maks. puls`, bpm, en pulszone og et tempo som `4:30/km`. En procent eller zone uden et navngivet mål er effekt, og kun på en cykeltur. En procent regnes om til watt eller bpm ud fra den tærskel, der er gemt for sporten. Er der ingen gemt, står procenten alene. Ord, der nævner to mål, eller et mål Veloq ikke kan placere, forbliver ord.

## Sådan kører trinnene

- Et tidstrin tæller ned på bevægelsesuret, så en pause æder ikke af det.
- Et trin sat efter distance slutter, når du har tilbagelagt den.
- Et trin med ingen af delene venter, til du trykker på **Næste trin**.
- Et mål vises, som planen skrev det, og for effekt og puls står det rigtige tal ud fra din tærskel ved siden af, for eksempel `75% FTP (180 W)`. Et tempomål står, som det er skrevet.

Et trinskift vises på optagelsesskærmen. Det bliver ikke sagt højt, giver ikke vibration og vises ikke på låseskærmen, og det lukker ikke en omgang.

## En planlagt styrketræning

En planlagt styrketræning bliver læst linje for linje. En linje som `Squat 3x10 40 kg rest 90s` bliver til en øvelse med tre sæt på ti, fyrre kilo og 90 sekunders hvile. Et interval som `3x8-12` planlægger det laveste tal. En linje, Veloq ikke kan læse, bliver gemt som en note, så intet går tabt. [Styrketræning](../strength-workouts/) fortæller, hvordan træningen optages.

## At følge en gemt rute

På optagelsesskærmen kan du trykke på en rutelinje på kortet eller vælge **{{label recording.routeOverlay.title}}**. Veloq tilbyder dine egne gemte ruter for den sport, der starter tæt på dig, og derefter **{{label recording.routeOverlay.allRoutes}}**. Intet bliver fulgt, før du vælger en, og en strækning kan ikke følges.

Mens du følger, viser skærmen den resterende distance. Næste sving vises i god tid, og hvis du kommer væk fra ruten, vises det med det samme, med én vibration på Android. Svingvejledningen bliver på skærmen. [At følge en rute](../../routes-and-sections/following-a-route/) har reglerne for på, af og tilbage.
