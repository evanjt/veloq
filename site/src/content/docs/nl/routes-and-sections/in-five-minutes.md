---
title: Routes en secties in vijf minuten
description: Wat routes en secties zijn, waar ze in de app wonen en de twee dingen die je als eerste kunt doen.
sidebar:
  order: 2
translatedFrom: 47d53dadff5eb30927239508013bf2c08ddb8f59
claims:
  - says: A route needs at least the minimum length, and its length must be close to the others in its group.
    proof: modules/veloqrs/rust/tracematch/src/grouping.rs#min_route_distance
  - says: A section needs at least the minimum number of visits, a shorter stretch needs more of them, and a large library needs one more.
    proof: modules/veloqrs/rust/tracematch/src/sections/unified.rs#required_visits_for_length
  - says: Detection runs on the phone, and settings let you switch route matching off.
    proof: src/i18n/locales/en-GB.json#routeMatchingOff
  - says: The Climb control on Sections offers one measure at a time, total climb or average grade, and choosing the other clears the band set.
    proof: src/features/routes/components/NarrowingPanel.tsx
  - says: A section's total climb is the figure its row prints, the loss of a descent, the gain of a climb, and none under the least the row prints.
    proof: modules/veloqrs/rust/veloqrs/src/sections/mod.rs#shown_elevation
  - says: A route's climb is the climb of its representative activity, and a route whose activity is under a kilometre has no climb per kilometre.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/routes_screen.rs
  - says: A section or route with no figure for the measure chosen is left out while a band of that measure is set.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/routes_screen.rs
  - says: Sections and routes share one narrowing panel, opened from the filters button on each list.
    proof: src/features/routes/components/NarrowingPanel.tsx
  - says: With the panel shut, each set filter is a chip that removes only itself, and clear all appears once two are set.
    proof: src/features/routes/components/CatalogueListHeader.tsx
  - says: Within keeps the sections and routes within 5, 10, 25 or 50 km of you, and asks for your location first.
    proof: src/features/routes/lib/routesScreenQuery.ts#WITHIN_KM_STEPS
---

Open **{{label settings.routesAndSections}}** in Instellingen om te zien wat Veloq heeft gevonden. Alles op deze pagina komt uit activiteiten die je al hebt gesynchroniseerd.

{{walk settings-routes-and-sections}}

## Routes

Een route is een groep activiteiten die hetzelfde pad namen. Twee activiteiten horen bij dezelfde route als ze minstens {{fact matching.minMatchPercent}} procent overlappen, binnen {{fact matching.lengthDifferencePercent}} procent van elkaars lengte liggen en elk minstens {{fact matching.minRouteMetres}} meter lang zijn. Richting maakt niet uit. De zondagse ronde met de klok mee en de andere kant op gereden is één route.

De knop **{{label narrow.climb}}** beperkt de lijst op hoogtemeters, één maat tegelijk. **{{label narrow.climbTotal}}** houdt de routes waarvan de representatieve activiteit binnen de band klom, in meters, of in voet bij imperiale eenheden. **{{label narrow.climbPerKm}}** houdt de routes waarvan de stijging gedeeld door de lengte van die activiteit binnen de band valt, in meters per kilometer, of voet per mijl bij imperiale eenheden. Een activiteit onder een kilometer heeft geen cijfer per kilometer, dus zijn route wordt weggelaten zolang die band is ingesteld. Een route zonder stijging wordt weggelaten zodra er een stijgingsband is ingesteld. De andere maat kiezen wist de band die je had ingesteld.

Tik op **{{label routes.filters}}** om het beperkingspaneel te openen. De knoppen **Binnen**, van vijf tot vijftig kilometer, houden de routes binnen de afstand die je kiest vanaf waar je bent. Ze hebben je locatie nodig, en zolang je die niet toestaat vraagt het paneel erom. **{{label narrow.usualTime}}** houdt de routes die je meestal rijdt in een tijdsband. **{{label narrow.months}}** houdt de routes die je rijdt in de maanden die je kiest, elke combinatie van de twaalf. **{{label narrow.length}}** houdt routes in een lengteband. Hoogtemeters, lengte, gebruikelijke tijd en maanden openen één voor één.

Met het paneel dicht verschijnt elk ingesteld filter als chip boven de lijst. Tik op het kruisje van een chip om alleen dat filter te verwijderen. **{{label narrow.clearAll}}** verwijdert ze allemaal zodra er twee of meer zijn ingesteld.

{{walk insights-routes}}

## Secties

Een sectie is een stuk weg dat meerdere van je activiteiten delen. Veloq heeft meerdere bezoeken aan een stuk nodig voordat het het een sectie noemt. Hoe korter het stuk, hoe meer bezoeken het nodig heeft, van {{fact sections.visitTiers.visits4}} voor een lang stuk tot {{fact sections.visitTiers.visits1}} voor een kort stuk, en een bibliotheek van meer dan {{fact sections.visitTiers.libraryOver}} activiteiten heeft er {{fact sections.visitTiers.libraryExtra}} meer nodig. De tabel staat in [hoe secties worden gevonden](../advanced/how-sections-are-found/).

Elke sectie bewaart één echt spoor: de lijn die een van je eigen activiteiten nam. Het is nooit een gemiddelde van meerdere activiteiten.

De knop **{{label narrow.climb}}** beperkt de lijst op hoogtemeters, één maat tegelijk. **{{label narrow.climbTotal}}** gebruikt het cijfer dat elke rij toont: de stijging van een sectie die stijgt, de daling van een die daalt, en de grootste van de twee voor een die geen van beide doet. Het is in meters, of voet bij imperiale eenheden. **{{label narrow.climbGrade}}** gebruikt de gemiddelde helling van de sectie in procent, met teken, dus een daling heeft een negatief hellingspercentage. Een sectie zonder cijfer voor de maat die je koos wordt weggelaten zolang er een band van is ingesteld, en de andere maat kiezen wist de band die je had ingesteld. Metrische of imperiale eenheden volgen de instelling in [weergave, eenheden en taal](../../activities-and-the-map/display-units-and-language/).

Tik op **{{label routes.filters}}** om hetzelfde beperkingspaneel te openen als dat van de routelijst. De knoppen **Binnen**, van vijf tot vijftig kilometer, houden de secties binnen de afstand die je kiest vanaf waar je bent, en hebben je locatie nodig. **{{label narrow.faster}}** en **{{label narrow.slower}}** houden de secties waarvan de laatste 3 passages die kant op gingen met meer dan de eigen spreiding van de sectie, zodra die zes passages heeft. Er kan er maar één van de twee worden ingesteld. De opmerking eronder luidt: {{label narrow.trendNote}}. **{{label narrow.kindAll}}**, **{{label narrow.kindClimbs}}** en **{{label narrow.kindDescents}}** houden elke sectie, alleen die stijgen of alleen die dalen. **{{label narrow.lastDone}}** houdt de secties die je in de laatste 7, 30, 90 of 365 dagen hebt gedaan. Hoogtemeters, lengte en laatst gedaan openen één voor één.

Met het paneel dicht verschijnt elk ingesteld filter als chip boven de lijst. Tik op het kruisje van een chip om alleen dat filter te verwijderen. **{{label narrow.clearAll}}** verwijdert ze allemaal zodra er twee of meer zijn ingesteld.

{{walk insights-sections}}

## Twee dingen om als eerste te doen

1. Open een sectie die je vaak rijdt en bekijk zijn beste inspanningen. Dat is de snelste manier om te zien waar de pagina voor dient.
2. Geef hem een naam die je herkent. Hernoemen staat op de pagina van de sectie.

## Als het er verkeerd uitziet

Een sectie die te lang of te kort is, of een parkeerplaats heeft opgeslokt, kun je met de hand herstellen. Zie [een sectie herstellen](../fixing-a-section/). Ziet de hele kaart er raar uit, begin dan bij de instellingen, en [afstellen](../advanced/tuning/) zegt wat elke doet.

Zet je routeherkenning uit in Instellingen, dan stopt Veloq met het groeperen van activiteiten. Wat het al vond blijft waar het is.
