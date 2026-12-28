---
title: Garmin-uret
description: At sætte Veloq-skærmen på et Garmin-ur, den plan, uret rummer, at følge en træning trin for trin, og hvad en iPhone kan i stedet.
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

Et Garmin-ur kan følge din plan med Veloq. Veloq-skærmen er et datafelt på urets egne aktivitetsskærme, så Garmin optager aktiviteten, som det altid gør. Veloqs del er planen, trinnene og strækningerne på skærmen. Forbindelsen kræver en Android-telefon. Har du en iPhone, så spring til [På en iPhone](#on-an-iphone).

Løftesiden af uret, med sine sæt og sin hvile, står under [Styrketræning](../strength-workouts/). Den gentages ikke her.

## At tilføje skærmen

Veloq kan ikke tilføje skærmen til uret eller starte en aktivitet dér. Det kan kun uret. Installer feltet fra Garmin Connect. Et ur har dataskærme for hver aktivitet, så tilføj Veloq-skærmen én gang for hver sport, du vil have den i:

1. Åbn aktiviteten (Strength, Run eller Bike) på uret og dens indstillinger.
2. Vælg Data Screens, og tilføj så en skærm.
3. Sæt et af dens felter til Veloq-feltet.
4. Start aktiviteten og rul til den skærm. Der står Veloq og så din plan.

Gør det for Strength, så Run, så Bike. Menunavnene varierer lidt mellem modellerne, så tjek dem mod din urs manual. Åbn **{{label remoteLink.title}}** og så **{{label garminWatch.title}}**, og en sport står som sat op, når dens skærm har sagt hej.

{{walk settings-linked-devices}}

## Hvad uret rummer

Uret rummer de åbne pas og løb for de næste {{fact recording.watchPlanDays}} dage, i dag medregnet, op til {{fact recording.watchPlanEntries}} poster. Poster med dato kommer først og poster uden dag til sidst. Noter og tid væk kommer aldrig med.

Uret holder sin egen dato. Uden en telefon i nærheden bliver morgendagens poster stadig til dagens, når dagen skifter, så listen passer om morgenen.

Planen går kun til uret med **{{label garminWatch.watchPlan.switch}}** slået til. Siden viser, hvad uret har bekræftet, og om en nyere version venter. Slå kontakten fra, så smider uret det, det rummede.

## At følge en post

Åbn en aktivitet på uret, så dens menu, og vælg **Plan**. Listen rummer posterne for den aktivitets sport, dagens først. Vælg en, så følger skærmen dens trin.

- Et tidstrin kører på aktivitetens ur, og et distancetrin på distance. Et trin uden nogen af delene venter på dig.
- LAP går til næste trin. På et trin, der venter, er LAP den måde, det slutter på.
- Sæt aktiviteten på pause, så stopper trinuret med den. Skærmen siger Paused.
- Menuen kan springe et trin over, gå et tilbage eller stoppe med at følge.

Garmin optager aktiviteten. Det gør Veloq ikke.

## Når aktiviteten kommer tilbage

Uret skriver den post, du fulgte, ind i aktiviteten. Når aktiviteten når Veloq, bliver den knyttet til den post, og posten står som udført. Kan posten ikke findes, eller passer to, knyttes intet, og aktiviteten forbliver uparret. Giv den selv til en post, som [Planlagte træninger](../planned-workouts/) beskriver.

## Valg af strækninger

**{{label garminWatch.sections.listTitle}}** på siden **{{label garminWatch.title}}** viser de strækninger, uret rummer, hver med sin bedste tid. En række siger, når en nyere bedste tid venter på at gå til uret. Hver række har **{{label garminWatch.sections.alwaysInclude}}** og **{{label garminWatch.sections.leaveOut}}**. En strækning, du altid tager med, sendes først. En strækning, du udelader, sendes aldrig. Tryk på valget igen for at give strækningen tilbage til Veloq. Dine valg gemmes i en backup og ryddes ved log ud.

## Indstillinger

Tre indstillinger ligger på siden **{{label garminWatch.title}}** under **{{label garminWatch.settings.title}}**. Uret viser **{{label garminWatch.settings.waiting}}**, indtil det bekræfter hver af dem.

- **{{label garminWatch.settings.show_sections}}** slår strækninger til eller fra under løb.
- **{{label garminWatch.settings.buzz_finish}}** får uret til at vibrere ved målet.
- **{{label garminWatch.settings.buzz_rest}}** får uret til at vibrere, når en pause slutter.

To indstillinger mere ligger andre steder.

- **{{label garminWatch.watchPlan.switch}}** ligger på siden **{{label garminWatch.title}}** og sender planen til uret.
- **{{label planReminder.vibrateSwitch}}** ligger på siden **{{label planReminder.pageTitle}}**. Den vibrerer uret ved hvert trin, og telefonen med.

## At holde det opdateret

**{{label garminWatch.watchPlan.updates}}.** Sådan virker det i dag: uret hører telefonen, når en aktivitet er åben. Veloq lover ikke, at en urskærm, der står lukket, bliver opdateret.

<a id="on-an-iphone"></a>

## På en iPhone

Planen går ikke til Veloq-skærmen på uret, som kræver en Android-telefon. Med udvekslingen slået til kan intervals.icu sende træninger til et ur, den understøtter. Det sættes op på intervals.icu. Siden **{{label planReminder.pageTitle}}** siger det og rummer kontakten til udvekslingen.

{{walk settings-plan-exchange}}
