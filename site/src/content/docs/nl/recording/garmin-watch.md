---
title: Het Garmin-horloge
description: Het Veloq-scherm op een Garmin-horloge zetten, het plan dat het horloge bewaart, een training stap voor stap volgen en wat een iPhone in plaats daarvan kan.
sidebar:
  order: 6
translatedFrom: e73e06d6ec76e435dd8fe8d3141559c0c6433a52
claims:
  - says: The Veloq screen is added to each sport's data screens on the watch, once for each sport, and Veloq cannot add it or start an activity there.
    proof: src/features/settings/components/GarminWatchPage.tsx
  - says: The watch holds the open sessions and races of the next days, today the first, up to a most, the dated ones before the ones for any day.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/watch_plan.rs#MOST_ENTRIES
  - says: The watch holds entries only for a window of days from today, today the first.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/watch_plan.rs#WINDOW_DAYS
  - says: The watch lists entries by its own date, so tomorrow's entry becomes today's with no phone near.
    proof: watch/garmin/source/PlanStore.mc#todayText
  - says: The activity menu on the watch lists the plan entries for the open activity's sport, and picking one follows it.
    proof: watch/garmin/source/LiftMenu.mc#plan
  - says: A LAP press moves a followed workout to its next step, and a step with no time or distance waits for it.
    proof: watch/garmin/source/LiftField.mc#onTimerLap
  - says: A followed step runs on the activity's timer, which stops with a pause, and the screen reads Paused.
    proof: watch/garmin/source/WorkoutScreen.mc#head
  - says: The step buzz is the phone's Vibrate at each step setting, sent to the watch with the plan.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/watch_plan.rs#current_settings
  - says: The plan goes to the watch only while the Plan on the watch switch is on, and turning it off makes the watch drop what it held.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/watch_plan.rs#plan_on
  - says: The watch writes the followed entry's handle into the activity, and an activity that names one open entry is joined to it as a recording, and with none or two it is left unpaired.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/plan_pairs.rs#join_named
  - says: An iPhone does not send the plan to the Veloq screen, and with the exchange on intervals.icu can send workouts to a watch it supports.
    proof: src/features/settings/components/PlanSettingsPage.tsx
---

Een Garmin-horloge kan samen met Veloq je plan volgen. Het Veloq-scherm is een gegevensveld op de eigen activiteitsschermen van het horloge, dus Garmin neemt de activiteit op zoals altijd. Het deel van Veloq is het plan, de stappen en de secties op het scherm. De koppeling heeft een Android-telefoon nodig. Heb je een iPhone, ga dan door naar [Op een iPhone](#on-an-iphone).

De liftkant van het horloge, met zijn sets en zijn rust, staat bij [Krachttrainingen](../strength-workouts/). Die wordt hier niet herhaald.

## Het scherm toevoegen

Veloq kan het scherm niet aan het horloge toevoegen en daar geen activiteit starten. Alleen het horloge kan dat. Installeer het veld via Garmin Connect. Een horloge bewaart gegevensschermen per activiteit, dus voeg het Veloq-scherm één keer toe voor elke sport waarin je het wilt:

1. Open op het horloge de activiteit (Strength, Run of Bike) en zijn instellingen.
2. Kies Gegevensschermen en voeg een scherm toe.
3. Zet een van de velden op het Veloq-veld.
4. Start de activiteit en scrol naar dat scherm. Er staat Veloq, en dan je plan.

Doe het voor Strength, dan Run, dan Bike. Menunamen verschillen een beetje tussen modellen, dus vergelijk ze met de handleiding van je horloge. Open **{{label remoteLink.title}}** en dan **{{label garminWatch.title}}**, en een sport staat als ingesteld zodra zijn scherm hallo heeft gezegd.

{{walk settings-linked-devices}}

## Wat het horloge bewaart

Het horloge bewaart de open sessies en wedstrijden van de komende {{fact recording.watchPlanDays}} dagen, vandaag inbegrepen, tot {{fact recording.watchPlanEntries}} vermeldingen. Vermeldingen met een datum komen eerst en vermeldingen voor elke dag als laatste. Notities en tijd weg gaan nooit mee.

Het horloge houdt zijn eigen datum bij. Zonder telefoon in de buurt worden de vermeldingen van morgen toch die van vandaag als de dag omslaat, dus de lijst klopt 's ochtends nog.

Het plan gaat alleen naar het horloge met **{{label garminWatch.watchPlan.switch}}** aan. De pagina toont wat het horloge bevestigde, en of er een nieuwere versie wacht. Zet de schakelaar uit en het horloge laat los wat het bewaarde.

## Een vermelding volgen

Open een activiteit op het horloge, dan zijn menu, en kies **Plan**. De lijst bevat de vermeldingen voor de sport van die activiteit, die van vandaag eerst. Kies er een en het scherm volgt zijn stappen.

- Een getimede stap loopt op de timer van de activiteit, en een stap op afstand op afstand. Een stap met geen van beide wacht op jou.
- LAP gaat naar de volgende stap. Op een stap die wacht, is LAP hoe hij eindigt.
- Pauzeer de activiteit en de stapklok stopt mee. Op het scherm staat Paused.
- Het menu kan een stap overslaan, er een teruggaan of stoppen met volgen.

Garmin neemt de activiteit op. Veloq niet.

## Als de activiteit terugkomt

Het horloge schrijft de vermelding die je volgde in de activiteit. Als de activiteit Veloq bereikt, wordt hij aan die vermelding gekoppeld, en de vermelding staat als gedaan. Is de vermelding niet te vinden, of passen er twee, dan wordt er niets gekoppeld en blijft de activiteit ongekoppeld. Geef hem dan zelf aan een vermelding, zoals [Geplande trainingen en routes](../planned-workouts/) beschrijft.

## De secties kiezen

**{{label garminWatch.sections.listTitle}}** op de pagina **{{label garminWatch.title}}** toont de secties die het horloge bewaart, elk met zijn beste tijd. Een rij zegt wanneer een nieuwere beste tijd wacht om naar het horloge te gaan. Elke rij heeft **{{label garminWatch.sections.alwaysInclude}}** en **{{label garminWatch.sections.leaveOut}}**. Een sectie die je altijd opneemt, wordt als eerste verstuurd. Een sectie die je weglaat, wordt nooit verstuurd. Tik de keuze nog eens aan om de sectie terug aan Veloq te geven. Je keuzes zitten in een back-up en worden gewist bij uitloggen.

## Instellingen

Drie instellingen staan op de pagina **{{label garminWatch.title}}** onder **{{label garminWatch.settings.title}}**. Het horloge toont **{{label garminWatch.settings.waiting}}** tot het elke bevestigt.

- **{{label garminWatch.settings.show_sections}}** zet secties tijdens hardlopen aan of uit.
- **{{label garminWatch.settings.buzz_finish}}** laat het horloge trillen bij de finish.
- **{{label garminWatch.settings.buzz_rest}}** laat het horloge trillen als een rust eindigt.

Twee andere instellingen staan elders.

- **{{label garminWatch.watchPlan.switch}}** staat op de pagina **{{label garminWatch.title}}** en stuurt het plan naar het horloge.
- **{{label planReminder.vibrateSwitch}}** staat op de pagina **{{label planReminder.pageTitle}}**. Het laat het horloge bij elke stap trillen, en de telefoon ook.

## Bijgewerkt blijven

**{{label garminWatch.watchPlan.updates}}.** Zo werkt het vandaag: het horloge hoort de telefoon als er een activiteit open is. Veloq belooft niet dat een horlogescherm dat dicht blijft wordt bijgewerkt.

<a id="on-an-iphone"></a>

## Op een iPhone

Het plan gaat niet naar het Veloq-scherm op het horloge, dat een Android-telefoon nodig heeft. Met de uitwisseling aan kan intervals.icu trainingen naar een horloge sturen dat het ondersteunt. Dat stel je in op intervals.icu. De pagina **{{label planReminder.pageTitle}}** zegt dat, en bevat de schakelaar voor de uitwisseling.

{{walk settings-plan-exchange}}
