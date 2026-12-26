---
title: Limits
description: What recording does not do, the figures that cap it, and the places where the live screen and the saved activity can differ.
sidebar:
  order: 5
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

These are the edges of recording as it stands, written down so that you do not look for something that is not there.

## What it does not do

- **It does not speak.** There is no voice coaching. A screen reader reads the notices, the split banner and the start and end of a rest, and Veloq speaks nothing of its own.
- **It does not lap by itself.** A lap comes from the **Lap** button or the Android notification. The split banner that shows each kilometre or mile is not a lap and is not written to the file.
- **It does not follow a section.** Only your own saved routes can be followed.
- **It does not start by itself from outside the app.** The icon's quick actions, the quick settings tile, a shortcut and a widget button open Veloq with the sport chosen, and you still press Start. A tap in a pocket therefore records nothing.
- **It does not upload anywhere but intervals.icu.** Nothing is written to Garmin, Apple Health or Health Connect.
- **It does not take speed from a wheel sensor.** A speed and cadence sensor gives its cadence. Its wheel readings are read and dropped.
- **It does not give an indoor activity a distance** unless a running foot pod sends one. A trainer ride has none.
- **It does not control a smart trainer**, and it does not record beat intervals, or heart rate on the lock screen.
- **It has no custom exercises** in a strength workout, and a saved workout cannot be renamed or deleted on the phone. You do those on the linked browser.

## Figures that cap it

- A sensor reading older than {{fact recording.sensorStaleSeconds}} s is not recorded. In the file a gap is written as no reading, never as zero.
- Importing a workout file is refused above {{fact recording.workoutImportMaxSteps}} played steps, once its repeats are written out.
- A failed upload is tried {{fact recording.uploadRetries}} times in all. The wait between tries starts from {{fact recording.uploadBackoffSeconds}} s, doubles with each failure, and stops growing at {{fact recording.uploadBackoffCapMinutes}} minutes. At rest the queue looks again every {{fact recording.uploadRestMinutes}} minutes. After that the activity waits for **Upload** in My recordings. An activity that intervals.icu refuses is kept, and says so.
- The phone's copy of an activity goes once the upload is confirmed, when Veloq has read the uploaded activity back. The activity stays in the library as the synced activity.

## Where the live screen and the saved activity can differ

- Climbing on the live tile is worked one reading at a time. The review screen, the saved recording and the uploaded file use the engine's figure.
- Warm-up sets are on the live screen but not in the file or the summary.
- A strength file and an upload follow the same rules as an activity's.
