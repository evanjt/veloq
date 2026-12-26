---
title: Als een sectie of route verandert
description: Waarom een lijn verschuift, splitst, samengaat of verdwijnt, waarom dat een paar activiteiten kan duren en hoe je leest wat er veranderde.
sidebar:
  order: 5
translatedFrom: cff8332c0a912a974892fecfe5dcccf3d6278865
claims:
  - says: A line that moves a little sideways, with its ends close to where they were, is redrawn at once. A larger move waits until several activities in a row draw it there.
    proof: modules/veloqrs/rust/tracematch/src/sections/identity.rs#RECUT_SIDEWAYS_M
  - says: A section that is no longer found is dissolved only after the same run of activities, so one activity cannot make it leave.
    proof: modules/veloqrs/rust/tracematch/src/sections/identity.rs#DEFAULT_K
  - says: A longer cut that leaves off more than a set share of a section's activities is separate ground, and splits off.
    proof: modules/veloqrs/rust/tracematch/src/sections/identity.rs#SPLIT_SHED_SHARE
  - says: When two sections turn out to be the same ground, one takes the other over, and a much shorter section does not take a much longer one's ground.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/identity.rs#MERGE_SIZE_RATIO
  - says: A section that left keeps its ground for a number of arrivals, and ground that forms again within it comes back as the same section.
    proof: modules/veloqrs/rust/tracematch/src/sections/identity.rs#TOMBSTONE_HORIZON_STEPS
  - says: A re-cut recalculates the record when the old best time was set over a different extent.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/history.rs#KIND_PR_REBASED
  - says: Putting a stored version back pins it, and the pin stays until the athlete lets go of it.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/history.rs#KIND_REVERTED
  - says: The Sections tab of an activity shows the newest change that names the activity under the section's row, and the changes of sections with no row below the list.
    proof: src/features/activity/components/ActivitySectionsSection.tsx
  - says: A change on an activity opens the section's history at that entry, which stays marked.
    proof: src/features/routes/screens/SectionHistoryCard.tsx
  - says: A section that merged or dissolved keeps its history, and its page points to the section that took over.
    proof: src/features/routes/screens/SectionHistoryCard.tsx
  - says: A route's history records activities joining and leaving, taking in and merging into other routes, splitting and dissolving.
    proof: modules/veloqrs/rust/veloqrs/src/migrations/m20261224_160832_route_history.sql
---

Je secties worden niet één keer getekend en dan met rust gelaten. Elke nieuwe activiteit is extra bewijs, en af en toe zegt dat bewijs dat een lijn net verkeerd getekend was. Veloq tekent hem opnieuw en schrijft op waarom.

## Waardoor een sectie verandert

- **Een lijn verschuift.** Nieuwe activiteiten liggen net naast de oude lijn, dus de lijn wordt opnieuw over ze heen getekend. De sectie is dezelfde sectie op net iets ander terrein.
- **Een sectie splitst.** Een langere knip is alleen een hertekening zolang hij de activiteiten van de sectie houdt. Zou hij er meer dan {{fact sections.splitShedPercent}} procent van laten vallen, dan is het apart terrein en splitst het af als een eigen sectie.
- **Twee secties gaan samen.** Twee lijnen blijken één stuk terrein te zijn. De een neemt het over en de ander gaat erin op. Een veel kortere sectie neemt nooit het terrein van een veel langere over.
- **Een sectie verdwijnt.** Het terrein wordt niet meer gevonden, dus de sectie wordt opgeheven.

Je kunt een sectie ook zelf wijzigen, en dat staat ook in zijn geschiedenis. [Een sectie herstellen](../fixing-a-section/) behandelt die wijzigingen.

## Waarom het een paar activiteiten duurt

Eén vreemde activiteit hoort je secties niet opnieuw te tekenen. Een lijn die tot {{fact sections.sidewaysWaitMetres}} meter opzij schuift, met uiteinden die minder dan {{fact sections.endWaitMetres}} meter bewegen, wordt meteen opnieuw getekend. Alles wat groter is wacht tot {{fact sections.changeConfirmations}} activiteiten op rij erom vragen. Een sectie die niet meer gevonden wordt, wordt pas na dezelfde reeks opgeheven.

Een wijziging verschijnt dus een paar activiteiten na het eerste teken ervan. Synchroniseer een bibliotheek in één keer en hij eindigt op dezelfde lijnen als een die activiteit voor activiteit werd gesynchroniseerd.

## Waar een wijziging staat

Open een activiteit en tik op de tab **{{label activityDetail.tabs.sections}}**. Een sectie waarvan de lijn rond die activiteit veranderde, zegt dat in één regel onder zijn rij. Een sectie zonder rij op de activiteit zet zijn wijziging in de kaart **{{label sectionHistory.changesTitle}}** onder de lijst.

Tik op een wijziging om de **{{label sectionHistory.title}}** van de sectie te openen. De vermelding waar je vandaan kwam is gemarkeerd, en de pagina scrolt ernaartoe. Je komt op dezelfde pagina via het menu van een sectie.

{{walk activity-section-change}}

Een activiteit was in de buurt van een wijziging. Hij veroorzaakte die niet, dus de regel zegt wat er met de sectie gebeurde en niet wie het deed.

## Voor en na lezen, en een lijn vastzetten

Elke vermelding zegt wat er veranderde en, als het kan, waarom: de uiteinden liggen nu waar de meeste van je activiteiten omkeren, of een stuk viel weg omdat weinig activiteiten het dekken. Daaronder staan de activiteiten die na de wijziging kwamen.

Een vermelding van een herknipping heeft een knop **{{label sectionHistory.beforeAndAfter}}**. Die tekent de oude lijn en de nieuwe alleen op de kaart, zodat je ziet waar ze uit elkaar gaan. Een vermelding met één lijn heeft in plaats daarvan **{{label sectionHistory.showOnMap}}**.

Een herknipping kan het record verplaatsen. Werd de oude beste tijd over een ander bereik gezet, dan wordt het record opnieuw uitgerekend voor de huidige start en finish van de sectie, en de vermelding zegt dat. Reeksen kleine hertekeningen die niets verplaatsten worden samengevouwen tot één gedempte regel, zoals [Een sectie lezen](../reading-a-section/) beschrijft.

**Wat vastzetten vasthoudt.** De geschiedenis bewaart opgeslagen versies van de lijn. **{{label sectionHistory.revert}}** zet er een terug en vraagt eerst. De sectie staat dan vast op die lijn, en de detectie laat hem daar tot je op **{{label sectionHistory.unpin}}** tikt. Losmaken wordt ook in de geschiedenis vastgelegd, en vanaf dan tekent de detectie de lijn weer zelf.

{{walk section-history}}

## Waar secties heen gaan als ze verdwijnen

Een sectie die samenging of werd opgeheven, wordt niet verwijderd. Zijn pagina opent op zijn geschiedenis, die zegt wat er van hem werd. Een samengegane sectie wijst naar de sectie die hem overnam, en een sectie met een opgeslagen lijn kan worden hersteld. Vormt het terrein zich opnieuw binnen {{fact sections.returnArrivals}} nieuwe activiteiten nadat een sectie verdween, dan komt hij terug als diezelfde sectie, met zijn naam en geschiedenis.

Secties die een app-update verving, worden ook bewaard. Ze staan onder **{{label sectionHistory.seeRetired}}**, in de instellingen voor routes en secties, en er een herstellen zet hem terug zoals hij was.

{{walk settings-routes-and-sections}}

## Routes

Een route is een groep hele activiteiten, dus zijn wijzigingen gaan over wie erin zit. Zijn geschiedenis zegt wanneer een activiteit erbij kwam of vertrok, wanneer de route een andere route opnam of erin opging, wanneer een route ervan afsplitste, wanneer zijn referentieactiviteit veranderde en wanneer hij werd opgeheven. Een activiteit die erbij komt, toont hoe goed hij overeenkwam. [Hoe routes worden gematcht](../advanced/how-routes-are-matched/) geeft de regel.

Een route die opging in een andere houdt zijn geschiedenis, en zijn pagina wijst naar de route die hem opnam. Open de geschiedenis van een route vanaf zijn pagina, net als bij een sectie.
