---
title: Je training plannen
description: Plan deze week of een andere, kijk terug, wijs toe wat je deed aan wat je plande en krijg elke ochtend een herinnering. Geen intervals.icu-account nodig.
sidebar:
  order: 9
translatedFrom: a6933bf07798a3b2c83b864a2aba8d9557f4d472
claims:
  - says: The plan is kept on the phone, held in every backup and needs no intervals.icu account.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/week_plan/plan_read.rs#build_weeks
  - says: Weeks lists the weeks of the plan, earlier and later, and a week opens from it.
    proof: src/features/plan/screens/PlanWeeksView.tsx
  - says: A race has its own sheet, and Weeks can show the weeks before it.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/week_plan/race.rs
  - says: Assigning past weeks lists past sessions and races that no activity answers, and assigns only what the athlete ticks.
    proof: src/features/plan/screens/PlanAssignScreen.tsx
  - says: An activity's page can add the activity to an entry, change its entry, or start a new entry from it.
    proof: src/features/fitness/lib/activityPlan.ts
  - says: Saving weeks as a plan and using a plan only add, and never change a week already written.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/week_plan/plan_use.rs#use_plan
  - says: The Share the plan sheet writes a calendar file or a spreadsheet for the days chosen.
    proof: src/features/plan/screens/PlanShareSheet.tsx
  - says: A workout file is read and shown before anything is added to the plan.
    proof: src/features/plan/lib/workoutFile.ts
  - says: The daily reminder holds one notification a day for each of the next 14 days, none for a day with nothing planned.
    proof: src/features/settings/lib/planReminder/planReminder.ts
  - says: The Plan widget keeps the coming week on the phone and picks today by the phone's date.
    proof: modules/veloqrs/rust/veloqrs/src/widget_snapshot/plan.rs#shown
---

Een plan in Veloq is van jou. Schrijf het op de telefoon, pas het aan als de week ontspoort, en zet wat je deed naast wat je van plan was. Het werkt allemaal zonder intervals.icu-account. Heb je er een, dan kan het ook gelijk worden gehouden, een keuze die je later maakt en die aan het eind aan bod komt.

## Je eerste week

Open de tab Fitness en ga naar de pagina Kalender. De kaart **{{label weekPlan.title}}** is de week. Tik op een dag, zeg dinsdag, op **{{label weekPlan.add}}** en typ wat je van plan bent, zoals „Rustige duurloop, 45 minuten”. Meer is niet nodig. Sport, tijd en de rest staan onder **{{label weekPlan.more}}** voor als je ze wilt.

{{walk fitness-plan}}

Het scherm **{{label plan.title}}** is dezelfde week op volle grootte. De twee wegen erheen, de drie cijfers bovenaan en wat elke rij betekent staan bij [het scherm Plan](../the-plan-screen/).

## Een gewone week

De meeste weken zijn de vorige met wat wijzigingen. **{{label weekPlan.copy}}** haalt de regels van een eerdere week binnen, of wat je er echt in deed. Houd een vermelding ingedrukt om hem naar morgen, volgende week of een willekeurige dag te verplaatsen. Onder **{{label weekPlan.more}}** maakt **{{label weekPlan.repeats}}** van een loopsessie of een zwemsessie een reeks die elke week of om de week terugkomt.

Tijd weg heeft een eigen soort vermelding, met een eerste en een laatste dag, of geen laatste dag zolang het nog duurt. Een week kan ook een notitie en doelen voor tijd, afstand of belasting bevatten. Een doel is een cijfer dat jij schreef. Veloq rekent er niets voor uit en vult niets in.

## Terugkijken en vooruitkijken

Elke week gaat open, voorbij of nog te komen, zonder grens in jaren. Stap met **{{label weekPlan.previousWeek}}** en **{{label weekPlan.nextWeek}}**, of open **{{label plan.weeks.switchWeeks}}** om de weken als lijst te zien. Een week van vorige maand of van jaren geleden kost niet meer om te openen dan deze.

In de weken kun je met **{{label plan.weeks.select}}** weken aanvinken om ze te **{{label plan.weeks.copy}}**, te **{{label plan.weeks.move}}** of als plan te bewaren.

## Een wedstrijd en de weken ernaartoe

**{{label weekPlan.addRace}}** zet een wedstrijd op een dag, met een letter voor hoe belangrijk hij is. Tik erop voor zijn eigen blad, dat de dagen aftelt. **{{label plan.race.weeksBefore}}** opent de weken met de wedstrijd onderaan, zodat de opbouw erboven staat.

## Opgeslagen trainingen en plannen

**{{label planLibrary.title}}**, in het menu bovenaan het scherm Plan, bewaart trainingen die je vaker gebruikt, zoals een zwemset of een benendag, en plannen. Een plan is een reeks weken zonder data. **{{label planLibrary.beginPlan}}** start er een op een maandag, of laat het eindigen op een wedstrijd die al in je plan staat, zodat een opbouw van acht weken in de wedstrijdweek eindigt. Een plan gebruiken voegt alleen toe. Het verandert nooit een week die je al schreef.

**{{label planLibrary.addFromFile}}** leest een trainingsbestand in FIT, ZWO, MRC of ERG en toont het voordat er iets wordt geschreven.

## Het plan naar buiten sturen

**{{label plan.share.title}}**, in het menu bovenaan, schrijft de dagen die je kiest als agendabestand of spreadsheet. Vermeldingen zonder dag staan alleen in de spreadsheet.

## Toewijzen wat je deed

Veloq kiest nooit de activiteit voor een vermelding. Een vermelding wordt alleen door een activiteit beantwoord als jij dat zegt, of als je de opname vanuit die vermelding startte. Niets wordt gekoppeld op dag of sport alleen.

Je kunt het op vier plekken zeggen:

- Vanuit een vermelding: open zijn dag en kies **{{label weekPlan.chooseActivity}}**.
- Vanuit een activiteit: zijn menu heeft **{{label weekPlan.planRow}}**, waar je hem aan een vermelding toevoegt, zijn vermelding wijzigt of er een nieuwe vermelding mee begint.
- Na een opname: het overzicht heeft een rij **{{label recording.plan.row}}**.
- Veel tegelijk: **{{label weekPlan.assignTitle}}**, in het menu bovenaan het scherm Plan, somt de voorbije sessies en wedstrijden op die door niets beantwoord zijn. Werd die dag één activiteit van dezelfde sport gedaan, dan noemt de rij hem, maar elk vakje begint leeg. Vink aan wat klopt en druk op **{{label weekPlan.assignButton}}**. De hele reeks is één wijziging met één Ongedaan maken.

Een voorbije vermelding die door niets beantwoord is, toont een streepje onder gedaan. Hij heet nooit gemist.

## De ochtendherinnering

Op de pagina **{{label planReminder.pageTitle}}** in Instellingen staat **{{label planReminder.switch}}** uit tot je hem aanzet. Staat hij aan, dan noemt hij de sessies en wedstrijden die voor de dag gepland staan. Een dag zonder plan krijgt geen herinnering.

De telefoon houdt de herinneringen voor de komende 14 dagen vast. Open je Veloq 14 dagen niet, dan stoppen ze tot je het weer opent. De pagina zegt dat onder de schakelaar. Herinneringen zijn één kanaal, **{{label planReminder.channelName}}**, dus het geluid en de instelling voor het vergrendelscherm ervan pas je zelf aan in de instellingen van de telefoon.

{{walk settings-plan-exchange}}

## Op het beginscherm

De widget Plan toont vandaag, en op een middelgrote widget ook de volgende twee dagen. Tik op een rij en Plan opent op die dag. Hoe je hem instelt staat bij [widgets en snelkoppelingen](../../recording/widgets-and-shortcuts/).

## Met intervals.icu

Met een intervals.icu-account komen trainingen uit je kalender in dezelfde week te staan als je eigen. Je kunt er een alleen in Veloq verplaatsen of wijzigen. Je eigen vermeldingen gelijk houden met intervals.icu is een schakelaar op de pagina **{{label planReminder.pageTitle}}**, **{{label planExchange.switch}}**, uit tot je hem aanzet. Beide staan bij [het scherm Plan](../the-plan-screen/) en [plannen uitwisselen](../../sources/exchanging-plans/).

Zonder account is het plan precies hetzelfde, alleen zijn er geen ontvangen trainingen om te tonen.
