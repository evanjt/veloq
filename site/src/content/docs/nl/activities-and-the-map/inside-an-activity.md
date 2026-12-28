---
title: In een activiteit
description: De kaart achter het blad, de tabs erop, de statistiekkaarten en waar elk cijfer vandaan komt.
sidebar:
  order: 4
translatedFrom: bae1423468555cf1ca8e32ba2f0eafc8fb8966eb
claims:
  - says: An activity opens as a map with a sheet that rests at Peek, Half or Full, and as one plain page when it has no track.
    proof: src/features/activity/components/ActivityDetailScreenContent.tsx
  - says: The tabs are Charts always, Exercises for strength, Lengths for pool swims, and Route and Sections for activities with GPS when route matching is on.
    proof: src/features/activity/components/ActivityDetailCard.tsx
  - says: Map layers on an activity holds the style, 3D, colour by gradient, and the heatmap, sections and routes around it.
    proof: src/features/maps/components/DetailMapLayers.tsx
  - says: Colour by gradient uses steps at 2, 5 and 10 percent, not a smooth ramp.
    proof: src/features/maps/lib/divergingStep.ts
  - says: The overflow menu in the header holds Edit this screen once the charts have blocks to arrange, as the section, route and fitness screens do.
    proof: src/features/activity/components/ActivityOverflowMenu.tsx
  - says: The stat cards are load, power, heart rate, cadence, speed, new ground, energy and conditions, and a card whose stream is already drawn as a lane is left out.
    proof: src/features/activity/lib/statListLayout.ts
  - says: When critical speed moves, the pace card of that run or swim gives the step, as the power card does for an eFTP step.
    proof: src/features/activity/components/stats/useActivityStats.ts
  - says: The sections tab marks a section on the map on the first tap and opens it on the second.
    proof: src/features/activity/components/ActivitySectionsSection.tsx
  - says: A Where it is row at the foot of the first tab names the places that hold the activity, or the one that needs a look, and opens a list of every place with its status, what it gave and what can be done there.
    proof: src/features/activity/components/ActivityPlaces.tsx
  - says: intervals.icu reads as checked on the day its whole list last named the activity, uploaded on the day it read an upload back, and no longer there from the day the activity left its list.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/places.rs#activity_places
  - says: Under the places the list shows a Changes group of what Veloq recorded about the activity, a day's repeats of one figure folded into the first value before and the last after, and says none have been recorded when it holds none.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/places.rs#changes_read
  - says: When the activity produced a notification, the charts tab shows, under the stat cards, the notification as it was sent and the figures it was judged on.
    proof: src/features/activity/components/ActivityNotificationClaim.tsx#ActivityNotificationClaim
  - says: An activity recorded from a followed plan shows, on its charts tab, one row a step with what it planned and what was done, its time and the plain average in each target's measure, and a step after the end reads Not reached. An activity that kept no step log lists its paired entry's planned steps on their own, and its laps are never lined up with them.
    proof: src/features/activity/components/ActivityPlanSteps.tsx#ActivityPlanSteps
  - says: The Conditions card's temperature is the weather intervals.icu holds for the activity when it has one, and a device sensor reading names the device sensor instead.
    proof: src/features/activity/components/stats/useActivityStats.ts
  - says: The Conditions card's details list the range, strongest gust and direction from the weather series intervals.icu holds, each only when that series is held.
    proof: src/features/activity/components/stats/useActivityStats.ts
---

Tik op een kaart in de feed en de activiteit opent.

{{walk tab-feed}}

## De kaart en het blad

De track staat op de kaart, en erboven ligt een blad. Het blad rust op drie hoogtes, **{{label maps.sheetStop.peek}}**, half en vol, zodat je de cijfers kunt lezen en toch kunt zien waar je was. Sleep het ertussen. Een activiteit zonder track, een gymsessie of een rit op de rollen, is één gewone pagina.

{{walk activity-sheet}}

Op een tablet, of in een breed genoeg venster, staat het blad naast de kaart in plaats van erover.

De drie puntjes in de kop bevatten de acties van de activiteit. **{{label layout.editTitle}}** opent de editor voor de grafieken, statistiekkaarten en zones, zodra de grafieken blokken hebben om te ordenen. Zie [de schermen naar je hand zetten](../making-the-screens-yours/).

## De knoppen van de kaart

**{{label maps.layers}}** bevat wat de kaart tekent:

- de kaartstijl, licht, donker of satelliet;
- 3D-terrein;
- **{{label maps.colorByGradient}}**, als de activiteit hoogte heeft. Het kleurt de track in stappen: vlak tot 2 procent, daarna 2 tot 5, 5 tot 10 en meer dan 10, koel voor bergaf en warm voor bergop; <!-- figure: the step edges in maps/lib/divergingStep.ts -->
- de **heatmap**, **secties** en **routes** rond deze activiteit. Alle drie staan eerst uit, en Veloq onthoudt je keuze apart voor activiteit-, sectie- en routekaarten.

{{walk activity-layers}}

Ernaast staan een knop voor de kaart op volledig scherm en een kompas dat verschijnt als je de kaart draait of kantelt. Tik op een sectie of de gevonden route op de kaart en zijn tab opent, met het blad opgetild vanaf de laagste stand.

Welke stijl, 3D of camera je ook achterlaat bij het verlaten van een activiteit, wordt voor die activiteit bewaard. Verlaat je 3D nadat je de camera hebt verplaatst, dan wordt het plaatje in de feed daarvan opnieuw getekend, met een ongedaanknop.

## De tabs

- **{{label activityDetail.tabs.charts}}** is er altijd. Zie [de grafieken lezen](../reading-the-charts/).
- **Oefeningen** is de eerste tab bij een krachttraining.
- **Banen** is voor een zwemtraining in het bad: een tabel per slag en elke baan.
- **{{label activityDetail.tabs.route}}** vergelijkt deze activiteit met je andere op dezelfde route, of zegt dat er nog geen match is. Daaronder somt **{{label routeHistory.changesTitle}}** elke wijziging op aan een route die deze activiteit noemt, zoals bij een route aansluiten of het verschuiven van de route waaruit ze getekend is, met de match bij het aansluiten. Een route die sindsdien is samengevoegd, toont haar wijzigingen nog steeds. Tik op een om die in de geschiedenis van die route te openen.
- **{{label activityDetail.tabs.sections}}** heeft een kaart voor elke sectie die de activiteit kruist, elk met een klein plotje van je tijden. De bovenste regel telt records, sneller en langzamer en zegt dan hoeveel secties veranderden, dat er geen veranderde, of dat er nog gecontroleerd wordt. Tik eenmaal op een kaart om hem op de kaart te markeren en nog eens om hem te openen. Veeg er een weg om hem van deze activiteit te verwijderen, met een ongedaanknop. Als de lijn van een sectie opnieuw werd getrokken of zijn record rond deze activiteit verschoof, zegt zijn kaart dat in één regel onder het plotje. Tik op de regel om de geschiedenis van die sectie bij die plek te openen. Onder de kaarten houdt **{{label sectionHistory.changesTitle}}** de wijzigingen zonder kaart erboven, zoals een sectie die er inmiddels niet meer is, met de reden en het record. Hij zegt waar de activiteit rond de wijziging was, nooit dat ze die veroorzaakte.

De tabs voor route en secties verschijnen bij activiteiten met gps, en alleen als routeherkenning aan staat. Zie [routes en secties](../../routes-and-sections/).

## Waarom je een melding kreeg

Een activiteit die een melding opleverde toont, onder de statistiekkaarten op zijn tab met grafieken, **{{label activity.notificationClaim.title}}**. Daar staat de melding zoals hij is verstuurd en de cijfers waarop hij werd beoordeeld: je tijd op een sectie tegenover de tijd om te verslaan, of de watts van een drempelstap. Was de routeherkenning nog niet rond toen de melding werd verstuurd, dan zegt het dat. Een activiteit die er geen opleverde toont niets.

## Het plan dat hij volgde

Een activiteit die Veloq opnam terwijl hij een plan volgde toont **{{label activityDetail.planSteps.title}}** op zijn tab met grafieken, één rij per stap in de volgorde van het plan. **{{label activityDetail.planSteps.planned}}** is de tijd of afstand van de stap en zijn doel zoals het plan het schreef. **{{label activityDetail.planSteps.done}}** is hoe lang de stap duurde en het gewone gemiddelde van de stream in de maat van het doel: watt, hartslag of tempo. Een stap die de opname nooit bereikte staat als **{{label activityDetail.planSteps.notReached}}**. Er wordt niets gescoord, aangevinkt of gekleurd.

Alleen een opname die zijn stappen volgde weet waar elke stap was. Elke andere activiteit met een planvermelding met stappen toont een tweede lijst **{{label activityDetail.planSteps.title}}** met alleen de geplande stappen van de vermelding, met van elke de tijd of afstand, en zijn rondes blijven in hun eigen lijst. Geen rij koppelt een stap aan een ronde, ook niet als de aantallen toevallig overeenkomen.

## Statistiekkaarten

Onder de grafieken staan kaarten voor trainingsbelasting, vermogen, hartslag, cadans, snelheid of tempo, nieuw terrein, energie en omstandigheden. Een kaart verschijnt als de activiteit het cijfer heeft, en er wordt er een weggelaten als zijn stream al een baan in de grafiek is. Tik op een kaart voor het blad erachter: het maximum, de cijfers die ernaast staan en, bij hartslag, de rusthartslag en variabiliteit van die dag.

Een run of zwemtraining die je kritieke snelheid verschoof, toont de stap op zijn tempokaart, in plaats van het maximum: **{{label statsScreen.criticalSpeed}}**, het bereikte tempo en de seconden waarmee het tempo verschoof. De eFTP-stap van een fietsactiviteit verschijnt op dezelfde manier op zijn vermogenskaart. Een stap die het getoonde tempo ongewijzigd laat, wordt niet getoond. Een daling wordt getoond zoals ze is.

Een paar ervan zeggen waar ze vandaan komen:

- **Vereist intervals.icu** staat waar hartslagherstel, belasting of weer zou staan, bij een activiteit die intervals.icu niet heeft geleverd.
- **Nieuw terrein** is het aandeel van de kaartvakjes dat je aanraakte en dat geen eerdere activiteit had. Zie [nieuw terrein](../../maps-and-charts/advanced/new-ground/).
- **{{label activity.stats.conditions}}** is de temperatuur uit het weer dat intervals.icu voor de activiteit heeft, en de kaart noemt intervals.icu. De details noemen het bereik van temperatuur en gevoelstemperatuur, het windbereik, de sterkste windstoot en de richting waaruit de wind kwam, als {{label activity.stats.temperatureRange}}, {{label activity.stats.feelsLikeRange}}, {{label activity.stats.windRange}}, {{label activity.stats.strongestGust}} en {{label activity.stats.windFrom}}, gelezen uit de weerreeksen die intervals.icu heeft. Een rij verschijnt alleen voor een aanwezige reeks. Een sensormeting is die van je apparaat, en de kaart noemt die **{{label activity.stats.deviceSensor}}**.

## Waar hij staat

Onderaan de eerste tab, onder de grafieken of de oefeningen van een krachttraining, staat één regel: **{{label activity.places.title}}**. Die noemt **{{label activity.places.thisPhone}}** en elke dienst die de activiteit heeft, of het ene dat een blik waard is, zoals **{{label activity.places.status.notUploaded}}**.

{{walk activity-places-row}}

Tik erop voor het hele verhaal.

{{walk activity-places-sheet}}

De lijst heeft één regel per plek, en elke plek beweert alleen wat Veloq zag:

- **{{label activity.places.onThisPhone}}** is je bibliotheek. Die zegt wanneer het originele bestand bewaard wordt, en wanneer Veloq de activiteit zelf opnam.
- **intervals.icu** is gecontroleerd op de dag dat zijn hele lijst de activiteit het laatst noemde, geüpload op de dag dat het een upload teruglas, of niet meer aanwezig vanaf de dag dat Veloq zag dat hij de lijst verliet. Een kopie onder een ander account zegt niets over nu.
- **Garmin** is gelezen op de dag dat Veloq het las. Een activiteit die intervals.icu van Garmin kreeg, zegt dat hij van Garmin kwam, en dat is niet hetzelfde als vandaag in Garmin staan.
- **{{label activity.places.watch.name}}** is een Garmin-horloge aan een kabel, gelezen op de dag dat Veloq het las, of nu zolang het is aangesloten. Zie [Een Garmin-horloge aan een kabel](../../sources/garmin-watch-cable/).
- **Health Connect**, **Apple Health** en **{{label activity.places.files}}** zeggen wanneer ze gelezen zijn.

Onder elke plek staat wat die gaf, zoals de kaart, de grafieken, de ronden of de sets. Een plek die niets gaf, krijgt niets toegeschreven, dus hartslag wordt alleen genoemd als er een bron voor is vastgelegd.

Onder de plekken somt **{{label activity.places.changes.title}}** op wat Veloq zag veranderen, nieuwste eerst, elk met dag en reden. Een waarde die verschoof toont de oude en de nieuwe waarde en zegt of intervals.icu een nieuwe waarde stuurde, Veloq hem opnieuw mat of een samengevoegd bestand een completere opname gaf. Bij een bron die de activiteit verliet staat waarom de activiteit bleef. Meerdere wijzigingen van één waarde op één dag staan op één regel. Is er niets vastgelegd, dan zegt de groep **{{label activity.places.changes.none}}**, wat niet betekent dat er nooit iets veranderde.

Vanuit de lijst kun je de activiteit op intervals.icu openen, een opname van Veloq uploaden of opnieuw uploaden, Garmin koppelen, of een krachttraining ontkoppelen. Elke activiteit waarvan Veloq het bestand bewaarde, ook een import, kan ook naar intervals.icu, en opnieuw zodra intervals.icu hem niet meer heeft. Er gaat niets omhoog tot je tikt.

Kon een deel van een activiteit niet worden gelezen, dan zegt een melding welk deel, de track of de streams.

## Een activiteit die je niet kunt openen

Een verwijderde activiteit opent een pagina met haar naam, sport, dag en afstand, en de dag dat ze verdween. Ze zegt waarom als ze dat weet: ze verliet intervals.icu, ze werd verwijderd in de gezondheidsopslag waar ze vandaan kwam, of je verwijderde haar in Veloq. Er is geen nieuwe poging, want er valt niets meer te downloaden.

Als de opgeslagen details van een activiteit beschadigd zijn en er geen kopie meer is om ze uit te herstellen, zegt de pagina dat, met de dag dat Veloq het merkte. Veloq probeert eerst zijn kopieën, dus je ziet dit pas als die op zijn.
