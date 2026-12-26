---
title: GPS and auto-pause
description: How often the phone is asked for a position, which positions Veloq keeps, what it does when the signal goes, and when an activity pauses itself.
sidebar:
  order: 1
claims:
  - says: The three presets differ in the accuracy asked of the phone and the time between fixes, and none has a distance filter.
    proof: src/features/recording/lib/gpsConfig.ts#GPS_MODE_OPTIONS
  - says: A fix less accurate than the accuracy filter is dropped, and a fix with no accuracy figure is kept.
    proof: src/features/recording/lib/gpsQuality.ts#gpsFixKept
  - says: The accuracy filter and the auto-pause settings have a range the athlete may set them within.
    proof: src/features/recording/stores/RecordingPreferencesStore.ts#ACCURACY_REJECT_BOUNDS_M
  - says: A fix dated before the activity began, or not newer than the last one kept, is dropped.
    proof: src/features/recording/stores/RecordingStore.ts#addGpsPoint
  - says: A jump implying more than a ceiling speed for the sport is refused, and after a number of fixes that agree with each other the track continues from the new place, adding no distance across the jump.
    proof: src/features/recording/stores/RecordingStore.ts#REANCHOR_AFTER
  - says: The ceiling is set by the sport's family, and a sport outside running and walking takes the cycling ceiling.
    proof: src/features/recording/lib/sportCategoryDetector.ts#getMaxPlausibleSpeed
  - says: Distance is the sum of the straight-line steps between kept fixes, and speed is a step over its time.
    proof: src/features/recording/stores/RecordingStore.ts#addGpsPoint
  - says: Elevation gain on the live tile is worked from the mean of three readings and counts a climb once it clears a margin, while the review, the saved recording and the uploaded file read the engine's own figure.
    proof: src/features/recording/lib/elevationChange.ts#ELEVATION_GAIN_HYSTERESIS_M
  - says: With no fix since the activity began, a banner shows after one wait and takes its buttons after a longer one, unless the approximate-grant banner was shown first. None of them is a dialog. A signal lost later shows the banner only.
    proof: src/features/recording/hooks/useGpsSessionEffect.ts#useGpsSessionEffect
  - says: A refused location permission pauses the activity, and an approximate grant drops every fix.
    proof: src/features/recording/hooks/useGpsSessionEffect.ts#showApproximateLine
  - says: Auto-pause is on by default, runs only in GPS mode, and its stop speed depends on the sport's family.
    proof: src/features/recording/lib/sportCategoryDetector.ts#DEFAULT_AUTO_PAUSE_KMH
  - says: A sport outside cycling and running takes the walking stop speed.
    proof: src/features/recording/lib/sportCategoryDetector.ts#autoPauseCategory
  - says: Auto-pause waits a set time below the stop speed and resumes only at a higher speed, so noise around the threshold does not flap it.
    proof: src/features/recording/lib/autoPause.ts#RESUME_HYSTERESIS_FACTOR
  - says: Auto-pause cannot engage before the first movement.
    proof: src/features/recording/lib/autoPause.ts#createAutoPauseDetector
  - says: An auto-pause is dated back to when the stop began.
    proof: src/features/recording/lib/manualPause.ts#evaluateAutoPause
  - says: A pause made by hand is never ended by auto-pause, and turning auto-pause off during one makes it a pause of your own.
    proof: src/features/recording/lib/manualPause.ts#buildAutoPauseDetector
---

A GPS activity is a list of fixes, each a position with a time and, usually, an accuracy. This page says how often Veloq asks for one, which it keeps, and when a stop becomes a pause.

You set most of this under **{{label recording.settings}}**, in the groups **{{label recording.settingsGps}}** and **{{label recording.settingsAutoPause}}**. The accuracy filter, the auto-pause delay and the speed thresholds sit behind one row at the foot of the page, **{{label recording.fineTuning}}**, which shows **{{label recording.fineTuningDefault}}** until you change one of them.

## How often the phone is asked

**{{label recording.gpsMode}}** picks one of three presets. Each names an accuracy for the phone's location service to work to, and how long to wait between fixes.

| Preset | Accuracy asked of the phone | Time between fixes |
|---|---|---|
| {{label recording.gpsModes.high}} (the default) | The best the platform offers for navigation | {{fact recording.gpsIntervals.high}} s |
| {{label recording.gpsModes.balanced}} | High | {{fact recording.gpsIntervals.balanced}} s |
| {{label recording.gpsModes.batterySaver}} | Balanced | {{fact recording.gpsIntervals.batterySaver}} s |

None of them filters by distance, so the phone delivers a fix every interval whether or not you have moved. Auto-pause and the signal watch both need those fixes, and a distance filter would send none while you are standing still.

## Which fixes are kept

A fix is dropped when it is:

- **Too loose.** Less accurate than the **{{label recording.accuracyFilter}}**, which is {{fact recording.accuracyDefaultMetres}} m until you change it. You can set it from {{fact recording.accuracyBoundsMetres.min}} to {{fact recording.accuracyBoundsMetres.max}} m, in steps of 5 m, or 15 ft if you use imperial units. <!-- figure: the stepper's step in src/features/recording/screens/RecordingSettingsScreen.tsx, ACCURACY_SCALE, which no constant of the recording code owns --> A fix that carries no accuracy figure is kept, since nothing says it is loose. A fix better than {{fact recording.gpsGoodMetres}} m counts as a good one on the signal indicator.
- **Dated before the activity began**, which is a position the phone remembered from earlier or elsewhere.
- **Not newer than the last kept fix.** The foreground watch and the background task can both deliver around the moment the app leaves the screen, and only the newer is used.
- **Too far to be true.** See the next section.

### The jump guard

A jump between two fixes that implies more than a ceiling speed is GPS noise, a bounce off a wall or a first fix that snapped to the wrong street, and is refused. The ceiling follows the sport.

| Sport family | Ceiling |
|---|---|
| Cycling, and any sport that is not running or walking | {{fact recording.teleportMetresPerSecond.cycling}} m/s |
| Running | {{fact recording.teleportMetresPerSecond.running}} m/s |
| Walking | {{fact recording.teleportMetresPerSecond.walking}} m/s |

If {{fact recording.reanchorFixes}} refused fixes in a row agree with each other, the first position was the one that was wrong. The track then carries on from the new place and adds no distance across the jump, as it does for any gap.

### Distance, speed and climbing

Distance is the sum of the straight-line steps between kept fixes. Speed on the screen is that step over its time. Climbing on the live tile is the mean of three altitude readings, and a rise or fall counts once it clears {{fact recording.elevationGainMetres}} m from the last counted level. The review screen, the saved recording and the uploaded file use the engine's own figure for climbing instead, so the live tile can read a little differently from the finished ride.

## When the signal goes

Veloq watches for a gap in the fixes.

- **An activity that has had no fix since it began** shows a banner after {{fact recording.gpsWarningSeconds}} s, and after {{fact recording.gpsAlertSeconds}} s the banner grows buttons: **{{label recording.gpsAlertStop}}**, and one action that goes after the cause: opening the phone's settings, turning location on, or allowing precise location. It names the cause if it knows it: location turned off on the phone, or only approximate location granted. It sits at the top of the recording screen and never covers it, so the activity stays in view and **{{label recording.controls.pause}}** stays in reach. Close it to carry on without GPS. When the grant is approximate, that banner is shown at the start instead, and the later one is not repeated.
- **A signal lost later in the activity** shows the banner after {{fact recording.gpsWarningSeconds}} s without a fix, and no alert. The banner clears when a fix returns.

A refused location permission pauses the activity. Under an approximate grant every fix is dropped, because approximate location is too coarse to draw a track. Android can turn location on, or upgrade the grant, from inside the app. iOS can only open its own Settings.

## Auto-pause

Auto-pause is on by default, and works only for a GPS activity. It stops the clock when you are not moving, and starts it again when you are.

{{diagram auto-pause-decides}}

### What counts as a stop

The stop speed depends on the sport's family. Open **{{label recording.fineTuning}}** and change it under **{{label recording.settingsAutoPauseThreshold}}**, from {{fact recording.autoPauseSpeedBoundsKmh.min}} to {{fact recording.autoPauseSpeedBoundsKmh.max}} km/h.

| Sport family | Stop speed |
|---|---|
| Cycling | under {{fact recording.autoPauseKmh.cycling}} km/h |
| Running | under {{fact recording.autoPauseKmh.running}} km/h |
| Walking and every other sport | under {{fact recording.autoPauseKmh.walking}} km/h |

A sport that is not cycling or running takes the lowest figure. Set too high, a stop speed would cut real movement out of an average. Set too low, it would keep only drift.

### How long, and how it resumes

- The speed must stay under the stop speed for the **{{label recording.autoPauseDelay}}**, {{fact recording.autoPauseWaitSeconds}} s by default, which you can set from {{fact recording.autoPauseWaitBoundsSeconds.min}} to {{fact recording.autoPauseWaitBoundsSeconds.max}} s.
- It never fires before your first movement. A rider still clipping in at the start is not paused.
- The pause is dated back to when you stopped, not to when Veloq noticed, so the wait is not counted as moving time.
- It resumes when you reach {{fact recording.autoPauseResumeFactor}} times the stop speed. The gap between the two is there so that speed noise around the threshold does not pause and resume the activity again and again.
- A pause you made yourself is never resumed for you. Only a pause that auto-pause made ends when you set off.
- If you turn auto-pause off while it has paused you, that pause becomes your own, and ends when you press **{{label recording.controls.resume}}**.
