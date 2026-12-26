---
title: Grænser
description: Hvad optagelse ikke gør, de tal der sætter loft over den, og de steder, hvor den levende skærm og den gemte aktivitet kan afvige.
sidebar:
  order: 5
translatedFrom: 47ad74442a08c6f889e31503aec1a37cf1d8f86d
claims:
  - says: Laps are made by hand, from the Lap button or the Android notification, and a split banner is not a lap.
    proof: src/features/recording/hooks/useKmSplitBannerEffect.ts
  - says: A screen reader reads the notices and the split banner, and Veloq speaks nothing of its own.
    proof: src/features/recording/components/StatusSlot.tsx
  - says: Sensor readings older than a set time are not recorded, and in the file a gap is written as no reading, never as zero.
    proof: src/features/recording/lib/sensorSamples.ts#SENSOR_STALE_MS
  - says: An indoor activity's distance comes only from a running foot pod.
    proof: src/features/recording/stores/RecordingStore.ts
  - says: The wheel readings of a speed and cadence sensor are read and dropped, so only its cadence is recorded.
    proof: src/features/sensors/lib/sensorManager.ts
  - says: Activity uploads go to intervals.icu only.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/ride_uploads.rs#INTERVALS
  - says: A failed upload is tried a set number of times in all with a doubling wait, and the queue looks again at a set interval at rest.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/ride_uploads.rs#MAX_AUTO_RETRIES
  - says: The phone's recording and file are removed once the upload is confirmed and read back.
    proof: modules/veloqrs/rust/veloqrs/src/net/upload_recording/owed.rs
  - says: An import of a workout file is refused above a number of played steps.
    proof: modules/veloqrs/rust/veloqrs/src/fit/workout.rs#MAX_PLAYED
  - says: Warm-up sets stay out of the file and the summary.
    proof: modules/veloqrs/rust/veloqrs/src/strength/summary.rs
  - says: A route to follow comes from the athlete's own saved routes, and a section cannot be followed.
    proof: src/features/recording/hooks/useNearbyRouteOverlay.ts
  - says: Starting from outside the app opens it ready, and Start is still pressed by the athlete.
    proof: src/features/recording/lib/armCountdown.ts
---

Det her er kanterne af optagelse, som den er nu, skrevet ned, så du ikke leder efter noget, der ikke er der.

## Hvad den ikke gør

- **Den taler ikke.** Der er ingen stemmecoaching. En skærmlæser læser beskederne, delingsbanneret og starten og slutningen på en pause, og Veloq siger intet selv.
- **Den tager ikke runder af sig selv.** En runde kommer fra knappen **Runde** eller Android-notifikationen. Delingsbanneret, der viser hver kilometer eller mile, er ikke en runde og skrives ikke til filen.
- **Den følger ikke en strækning.** Kun dine egne gemte ruter kan følges.
- **Den starter ikke af sig selv udefra.** Ikonets hurtighandlinger, hurtigindstillingsfeltet, en genvej og en widgetknap åbner Veloq med sporten valgt, og du trykker stadig på Start. Et tryk i en lomme optager derfor ingenting.
- **Den uploader ikke andre steder end til intervals.icu.** Intet skrives til Garmin, Apple Health eller Health Connect.
- **Den tager ikke fart fra en hjulsensor.** En fart- og kadencesensor giver sin kadence. Dens hjulmålinger læses og droppes.
- **Den giver ikke en indendørsaktivitet en distance,** medmindre en løbs-fodsensor sender en. En trænertur har ingen.
- **Den styrer ikke en smart trainer,** og den optager ikke slagintervaller eller puls på låseskærmen.
- **Den har ingen egne øvelser** i et styrkepas, og et gemt pas kan ikke omdøbes eller slettes på telefonen. Det gør du i den koblede browser.

## Tal, der sætter loft

- En sensormåling, der er ældre end {{fact recording.sensorStaleSeconds}} s, optages ikke. I filen skrives et hul som ingen måling, aldrig som nul.
- Import af en træningsfil afvises over {{fact recording.workoutImportMaxSteps}} afspillede trin, når dens gentagelser er skrevet ud.
- En mislykket upload prøves {{fact recording.uploadRetries}} gange i alt. Ventetiden mellem forsøgene starter ved {{fact recording.uploadBackoffSeconds}} s, fordobles ved hver fejl og vokser ikke ud over {{fact recording.uploadBackoffCapMinutes}} minutter. I hvile kigger køen igen hvert {{fact recording.uploadRestMinutes}}. minut. Derefter venter aktiviteten på **Upload** under Mine optagelser. En aktivitet, intervals.icu afviser, beholdes og siger det.
- Telefonens kopi af en aktivitet forsvinder, når uploaden er bekræftet, og Veloq har læst den uploadede aktivitet tilbage. Aktiviteten bliver i biblioteket som den synkroniserede aktivitet.

## Hvor den levende skærm og den gemte aktivitet kan afvige

- Stigning på den levende flise regnes en måling ad gangen. Gennemgangsskærmen, den gemte optagelse og den uploadede fil bruger motorens tal.
- Opvarmningssæt er på den levende skærm, men ikke i filen eller oversigten.
- En styrkefil og en upload følger de samme regler som en aktivitets.
