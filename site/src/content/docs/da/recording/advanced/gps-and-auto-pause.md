---
title: GPS og autopause
description: Hvor ofte telefonen bliver bedt om en position, hvilke positioner Veloq beholder, hvad den gør, når signalet forsvinder, og hvornår en aktivitet sætter sig selv på pause.
sidebar:
  order: 1
translatedFrom: 92cd0d08883ab58c271969e4d53eb0f409b7dd02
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

En GPS-aktivitet er en liste af målinger, hver en position med et tidspunkt og som regel en nøjagtighed. Denne side siger, hvor ofte Veloq beder om en, hvilke den beholder, og hvornår et stop bliver til en pause.

Det meste af det indstiller du under **{{label recording.settings}}**, i grupperne **{{label recording.settingsGps}}** og **{{label recording.settingsAutoPause}}**. Nøjagtighedsfilteret, autopauseforsinkelsen og fartgrænserne ligger bag én række nederst på siden, **{{label recording.fineTuning}}**, som viser **{{label recording.fineTuningDefault}}**, indtil du ændrer en af dem.

## Hvor ofte telefonen bliver spurgt

**{{label recording.gpsMode}}** vælger en af tre forudindstillinger. Hver angiver en nøjagtighed, som telefonens lokationstjeneste skal arbejde efter, og hvor længe der ventes mellem målinger.

| Forudindstilling | Nøjagtighed, der bedes om fra telefonen | Tid mellem målinger |
|---|---|---|
| {{label recording.gpsModes.high}} (standard) | Det bedste, platformen tilbyder til navigation | {{fact recording.gpsIntervals.high}} s |
| {{label recording.gpsModes.balanced}} | Høj | {{fact recording.gpsIntervals.balanced}} s |
| {{label recording.gpsModes.batterySaver}} | Afbalanceret | {{fact recording.gpsIntervals.batterySaver}} s |

Ingen af dem filtrerer efter distance, så telefonen leverer en måling hvert interval, uanset om du har flyttet dig. Autopause og signalovervågningen har begge brug for de målinger, og et afstandsfilter ville ikke sende nogen, mens du står stille.

## Hvilke målinger der beholdes

En måling droppes, når den er:

- **For løs.** Mindre nøjagtig end **{{label recording.accuracyFilter}}**, som er {{fact recording.accuracyDefaultMetres}} m, indtil du ændrer den. Du kan sætte den fra {{fact recording.accuracyBoundsMetres.min}} til {{fact recording.accuracyBoundsMetres.max}} m i trin på 5 m, eller 15 fod, hvis du bruger imperiale enheder. <!-- figure: the stepper's step in src/features/recording/screens/RecordingSettingsScreen.tsx, ACCURACY_SCALE, which no constant of the recording code owns --> En måling uden nøjagtighedstal beholdes, da intet siger, at den er løs. En måling bedre end {{fact recording.gpsGoodMetres}} m tæller som en god på signalindikatoren.
- **Dateret før aktiviteten begyndte**, hvilket er en position, telefonen huskede fra tidligere eller et andet sted.
- **Ikke nyere end den sidste beholdte måling.** Forgrundsovervågningen og baggrundsopgaven kan begge levere omkring det øjeblik, appen forlader skærmen, og kun den nyeste bruges.
- **For langt væk til at være sand.** Se næste afsnit.

### Spring-vagten

Et spring mellem to målinger, der indebærer mere end en grænsehastighed, er GPS-støj, et tilbagekast fra en mur eller en første måling, der klikkede fast på den forkerte gade, og afvises. Grænsen følger sporten.

| Sportsfamilie | Grænse |
|---|---|
| Cykling og enhver sport, der ikke er løb eller gang | {{fact recording.teleportMetresPerSecond.cycling}} m/s |
| Løb | {{fact recording.teleportMetresPerSecond.running}} m/s |
| Gang | {{fact recording.teleportMetresPerSecond.walking}} m/s |

Hvis {{fact recording.reanchorFixes}} afviste målinger i træk er enige med hinanden, var den første position den forkerte. Sporet fortsætter så fra det nye sted og lægger ingen distance til hen over springet, som for ethvert hul.

### Distance, fart og stigning

Distancen er summen af de lige trin mellem beholdte målinger. Farten på skærmen er det trin over dets tid. Stigning på den levende flise er gennemsnittet af tre højdemålinger, og en stigning eller et fald tæller én gang, når det er {{fact recording.elevationGainMetres}} m fra det sidst talte niveau. Gennemgangsskærmen, den gemte optagelse og den uploadede fil bruger i stedet motorens eget tal for stigning, så den levende flise kan vise lidt andet end den færdige tur.

## Når signalet forsvinder

Veloq holder øje med et hul i målingerne.

- **En aktivitet, der ikke har haft nogen måling, siden den begyndte,** viser et banner efter {{fact recording.gpsWarningSeconds}} s, og efter {{fact recording.gpsAlertSeconds}} s får banneret knapper: **{{label recording.gpsAlertStop}}** og én handling, der går efter årsagen: at åbne telefonens indstillinger, slå lokation til eller give lov til præcis lokation. Den nævner årsagen, hvis den kender den: lokation slået fra på telefonen, eller kun omtrentlig lokation givet. Banneret sidder øverst på optageskærmen og dækker den aldrig, så aktiviteten bliver i syne, og **{{label recording.controls.pause}}** er inden for rækkevidde. Luk det for at fortsætte uden GPS. Når tilladelsen er omtrentlig, vises det banner i stedet ved starten, og det senere gentages ikke.
- **Et signal, der går tabt senere i aktiviteten,** viser banneret efter {{fact recording.gpsWarningSeconds}} s uden en måling og ingen advarsel. Banneret forsvinder, når en måling vender tilbage.

En afvist lokationstilladelse sætter aktiviteten på pause. Under en omtrentlig tilladelse droppes hver måling, fordi omtrentlig lokation er for grov til at tegne et spor. Android kan slå lokation til eller opgradere tilladelsen inde fra appen. iOS kan kun åbne sine egne Indstillinger.

## Autopause

Autopause er slået til som standard og virker kun for en GPS-aktivitet. Den stopper uret, når du ikke bevæger dig, og starter det igen, når du gør.

{{diagram auto-pause-decides}}

### Hvad der tæller som et stop

Stopfarten afhænger af sportens familie. Åbn **{{label recording.fineTuning}}** og ændr den under **{{label recording.settingsAutoPauseThreshold}}**, fra {{fact recording.autoPauseSpeedBoundsKmh.min}} til {{fact recording.autoPauseSpeedBoundsKmh.max}} km/t.

| Sportsfamilie | Stopfart |
|---|---|
| Cykling | under {{fact recording.autoPauseKmh.cycling}} km/t |
| Løb | under {{fact recording.autoPauseKmh.running}} km/t |
| Gang og enhver anden sport | under {{fact recording.autoPauseKmh.walking}} km/t |

En sport, der ikke er cykling eller løb, tager det laveste tal. Sat for højt ville en stopfart skære rigtig bevægelse ud af et gennemsnit. Sat for lavt ville den kun beholde drift.

### Hvor længe, og hvordan den genoptager

- Farten skal blive under stopfarten i **{{label recording.autoPauseDelay}}**, som standard {{fact recording.autoPauseWaitSeconds}} s, som du kan sætte fra {{fact recording.autoPauseWaitBoundsSeconds.min}} til {{fact recording.autoPauseWaitBoundsSeconds.max}} s.
- Den udløses aldrig før din første bevægelse. En rytter, der stadig klikker i ved starten, sættes ikke på pause.
- Pausen dateres tilbage til det tidspunkt, du stoppede, ikke til det, Veloq opdagede det, så ventetiden ikke tælles som bevægelsestid.
- Den genoptager, når du når {{fact recording.autoPauseResumeFactor}} gange stopfarten. Afstanden mellem de to er der, for at fartstøj omkring grænsen ikke sætter aktiviteten på pause og genoptager den igen og igen.
- En pause, du selv har lavet, genoptages aldrig for dig. Kun en pause, autopause lavede, slutter, når du tager af sted.
- Hvis du slår autopause fra, mens den har sat dig på pause, bliver den pause din egen og slutter, når du trykker på **{{label recording.controls.resume}}**.
