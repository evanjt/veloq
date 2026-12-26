---
title: Grenzen
description: Wat opnemen niet doet, de cijfers die het begrenzen en de plekken waar het live scherm en de bewaarde activiteit kunnen verschillen.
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

Dit zijn de randen van opnemen zoals het nu is, opgeschreven zodat je niet zoekt naar iets wat er niet is.

## Wat het niet doet

- **Het praat niet.** Er is geen stemcoaching. Een schermlezer leest de meldingen, de splitsbanner en het begin en einde van een rust voor, en Veloq zegt zelf niets.
- **Het maakt niet zelf een ronde.** Een ronde komt van de knop **Lap** of de Android-melding. De splitsbanner die elke kilometer of mijl toont is geen ronde en wordt niet naar het bestand geschreven.
- **Het volgt geen sectie.** Alleen je eigen bewaarde routes kunnen worden gevolgd.
- **Het start niet vanzelf van buiten de app.** De snelle acties van het icoon, de snelle-instellingentegel, een snelkoppeling en een widgetknop openen Veloq met de sport gekozen, en jij drukt nog steeds op Start. Een tik in een zak neemt dus niets op.
- **Het uploadt nergens anders heen dan naar intervals.icu.** Er wordt niets geschreven naar Garmin, Apple Gezondheid of Health Connect.
- **Het neemt geen snelheid van een wielsensor.** Een snelheids- en cadanssensor geeft zijn cadans. De wielmetingen worden gelezen en weggegooid.
- **Het geeft een indooractiviteit geen afstand**, tenzij een hardloop-footpod er een stuurt. Een rit op de trainer heeft er geen.
- **Het bestuurt geen slimme trainer**, en neemt geen hartslagintervallen op, of hartslag op het vergrendelscherm.
- **Het kent geen eigen oefeningen** in een krachttraining, en een bewaarde training kan op de telefoon niet worden hernoemd of verwijderd. Dat doe je in de gekoppelde browser.

## Cijfers die het begrenzen

- Een sensormeting ouder dan {{fact recording.sensorStaleSeconds}} s wordt niet opgenomen. In het bestand wordt een gat geschreven als geen meting, nooit als nul.
- Het importeren van een trainingsbestand wordt geweigerd boven {{fact recording.workoutImportMaxSteps}} afgespeelde stappen, nadat de herhalingen zijn uitgeschreven.
- Een mislukte upload wordt in totaal {{fact recording.uploadRetries}} keer geprobeerd. De wachttijd tussen pogingen begint bij {{fact recording.uploadBackoffSeconds}} s, verdubbelt bij elke mislukking en groeit niet verder dan {{fact recording.uploadBackoffCapMinutes}} minuten. In rust kijkt de wachtrij elke {{fact recording.uploadRestMinutes}} minuten opnieuw. Daarna wacht de activiteit op **Upload** in Mijn opnames. Een activiteit die intervals.icu weigert wordt bewaard, en zegt dat ook.
- De kopie van een activiteit op de telefoon verdwijnt zodra de upload is bevestigd, als Veloq de geüploade activiteit heeft teruggelezen. De activiteit blijft in de bibliotheek als de gesynchroniseerde activiteit.

## Waar het live scherm en de bewaarde activiteit kunnen verschillen

- Klimmen op de live-tegel wordt meting voor meting uitgerekend. Het overzichtsscherm, de bewaarde opname en het geüploade bestand gebruiken het cijfer van de engine.
- Opwarmsets staan op het live scherm maar niet in het bestand of de samenvatting.
- Een krachtbestand en een upload volgen dezelfde regels als die van een activiteit.
