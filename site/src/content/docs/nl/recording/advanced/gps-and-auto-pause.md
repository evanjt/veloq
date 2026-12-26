---
title: GPS en auto-pauze
description: Hoe vaak de telefoon om een positie wordt gevraagd, welke posities Veloq bewaart, wat het doet als het signaal wegvalt en wanneer een activiteit zichzelf pauzeert.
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

Een GPS-activiteit is een lijst met metingen, elk een positie met een tijd en meestal een nauwkeurigheid. Deze pagina zegt hoe vaak Veloq om een meting vraagt, welke het bewaart en wanneer een stop een pauze wordt.

Het meeste stel je in onder **{{label recording.settings}}**, in de groepen **{{label recording.settingsGps}}** en **{{label recording.settingsAutoPause}}**. Het nauwkeurigheidsfilter, de auto-pauzevertraging en de snelheidsdrempels staan achter één rij onderaan de pagina, **{{label recording.fineTuning}}**, die **{{label recording.fineTuningDefault}}** toont tot je er een verandert.

## Hoe vaak de telefoon het wordt gevraagd

**{{label recording.gpsMode}}** kiest een van drie voorinstellingen. Elke geeft een nauwkeurigheid op waarmee de locatiedienst van de telefoon moet werken, en hoe lang er tussen metingen wordt gewacht.

| Voorinstelling | Nauwkeurigheid gevraagd aan de telefoon | Tijd tussen metingen |
|---|---|---|
| {{label recording.gpsModes.high}} (de standaard) | Het beste wat het platform voor navigatie biedt | {{fact recording.gpsIntervals.high}} s |
| {{label recording.gpsModes.balanced}} | Hoog | {{fact recording.gpsIntervals.balanced}} s |
| {{label recording.gpsModes.batterySaver}} | Gebalanceerd | {{fact recording.gpsIntervals.batterySaver}} s |

Geen van drieën filtert op afstand, dus de telefoon levert elk interval een meting, of je nu bewogen hebt of niet. Auto-pauze en de signaalcontrole hebben die metingen allebei nodig, en een afstandsfilter zou er geen sturen zolang je stilstaat.

## Welke metingen worden bewaard

Een meting valt weg als die:

- **Te onnauwkeurig is.** Minder nauwkeurig dan het **{{label recording.accuracyFilter}}**, dat {{fact recording.accuracyDefaultMetres}} m is tot je het verandert. Je kunt het instellen van {{fact recording.accuracyBoundsMetres.min}} tot {{fact recording.accuracyBoundsMetres.max}} m, in stappen van 5 m, of 15 ft als je imperiale eenheden gebruikt. <!-- figure: the stepper's step in src/features/recording/screens/RecordingSettingsScreen.tsx, ACCURACY_SCALE, which no constant of the recording code owns --> Een meting zonder nauwkeurigheidscijfer wordt bewaard, want niets zegt dat hij onnauwkeurig is. Een meting beter dan {{fact recording.gpsGoodMetres}} m telt als goed op de signaalindicator.
- **Van voor de start van de activiteit is.** Dat is een positie die de telefoon nog van eerder of ergens anders onthield.
- **Niet nieuwer is dan de laatste bewaarde meting.** De voorgrondwatch en de achtergrondtaak kunnen allebei leveren rond het moment dat de app van het scherm verdwijnt, en alleen de nieuwste wordt gebruikt.
- **Te ver weg is om waar te zijn.** Zie de volgende sectie.

### De sprongbewaking

Een sprong tussen twee metingen die meer dan een plafondsnelheid inhoudt is GPS-ruis, een weerkaatsing tegen een muur of een eerste meting die op de verkeerde straat sprong, en wordt geweigerd. Het plafond volgt de sport.

| Sportfamilie | Plafond |
|---|---|
| Fietsen, en elke sport die niet hardlopen of wandelen is | {{fact recording.teleportMetresPerSecond.cycling}} m/s |
| Hardlopen | {{fact recording.teleportMetresPerSecond.running}} m/s |
| Wandelen | {{fact recording.teleportMetresPerSecond.walking}} m/s |

Als {{fact recording.reanchorFixes}} geweigerde metingen op rij het met elkaar eens zijn, was de eerste positie de foute. Het spoor gaat dan verder vanaf de nieuwe plek en voegt geen afstand toe over de sprong, zoals bij elk gat.

### Afstand, snelheid en hoogtemeters

Afstand is de som van de rechte stappen tussen bewaarde metingen. De snelheid op het scherm is die stap gedeeld door zijn tijd. Klimmen op de live-tegel is het gemiddelde van drie hoogtemetingen, en een stijging of daling telt zodra die {{fact recording.elevationGainMetres}} m van het laatst getelde niveau overschrijdt. Het overzichtsscherm, de bewaarde opname en het geüploade bestand gebruiken voor het klimmen in plaats daarvan het cijfer van de engine, dus de live-tegel kan een tikkeltje anders lezen dan de afgeronde rit.

## Als het signaal wegvalt

Veloq let op een gat in de metingen.

- **Een activiteit die sinds de start nog geen meting heeft gehad** toont een banner na {{fact recording.gpsWarningSeconds}} s, en na {{fact recording.gpsAlertSeconds}} s krijgt de banner knoppen: **{{label recording.gpsAlertStop}}** en één actie die de oorzaak aanpakt: de instellingen van de telefoon openen, locatie aanzetten of nauwkeurige locatie toestaan. Hij noemt de oorzaak als Veloq die kent: locatie staat uit op de telefoon, of alleen bij benadering toegestaan. Hij staat bovenaan het opnamescherm en bedekt het nooit, dus de activiteit blijft in beeld en **{{label recording.controls.pause}}** binnen bereik. Sluit hem om zonder GPS verder te gaan. Is de toestemming bij benadering, dan verschijnt die banner meteen bij de start, en wordt de latere niet herhaald.
- **Een signaal dat later in de activiteit wegvalt** toont de banner na {{fact recording.gpsWarningSeconds}} s zonder meting, en geen waarschuwing. De banner verdwijnt als er weer een meting komt.

Een geweigerde locatietoestemming pauzeert de activiteit. Bij toestemming bij benadering valt elke meting weg, omdat locatie bij benadering te grof is om een spoor te tekenen. Android kan locatie aanzetten of de toestemming verhogen vanuit de app zelf. iOS kan alleen zijn eigen Instellingen openen.

## Auto-pauze

Auto-pauze staat standaard aan en werkt alleen voor een GPS-activiteit. Ze zet de klok stil als je niet beweegt en laat hem weer lopen als je dat wel doet.

{{diagram auto-pause-decides}}

### Wat telt als een stop

De stopsnelheid hangt af van de sportfamilie. Open **{{label recording.fineTuning}}** en verander hem onder **{{label recording.settingsAutoPauseThreshold}}**, van {{fact recording.autoPauseSpeedBoundsKmh.min}} tot {{fact recording.autoPauseSpeedBoundsKmh.max}} km/u.

| Sportfamilie | Stopsnelheid |
|---|---|
| Fietsen | onder {{fact recording.autoPauseKmh.cycling}} km/u |
| Hardlopen | onder {{fact recording.autoPauseKmh.running}} km/u |
| Wandelen en elke andere sport | onder {{fact recording.autoPauseKmh.walking}} km/u |

Een sport die geen fietsen of hardlopen is, krijgt het laagste cijfer. Te hoog ingesteld snijdt een stopsnelheid echte beweging uit een gemiddelde. Te laag houdt ze alleen drift over.

### Hoe lang, en hoe het hervat

- De snelheid moet onder de stopsnelheid blijven gedurende de **{{label recording.autoPauseDelay}}**, standaard {{fact recording.autoPauseWaitSeconds}} s, die je kunt instellen van {{fact recording.autoPauseWaitBoundsSeconds.min}} tot {{fact recording.autoPauseWaitBoundsSeconds.max}} s.
- Ze slaat nooit toe vóór je eerste beweging. Een fietser die nog inklikt bij de start wordt niet gepauzeerd.
- De pauze wordt teruggedateerd naar het moment dat je stopte, niet naar het moment dat Veloq het merkte, dus de wachttijd telt niet mee als bewegingstijd.
- Ze hervat als je {{fact recording.autoPauseResumeFactor}} keer de stopsnelheid haalt. Het gat tussen de twee is er zodat snelheidsruis rond de drempel de activiteit niet steeds opnieuw pauzeert en hervat.
- Een pauze die je zelf maakte wordt nooit voor je hervat. Alleen een pauze die auto-pauze maakte eindigt als je wegrijdt.
- Zet je auto-pauze uit terwijl ze je gepauzeerd heeft, dan wordt die pauze van jou en eindigt ze als je op **{{label recording.controls.resume}}** drukt.
