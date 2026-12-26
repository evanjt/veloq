---
title: De kaart
description: Elke activiteit op één kaart, zijn filters en lagen, wat een tik doet en wat er onder een punt langskomt.
sidebar:
  order: 7
translatedFrom: 98065b794518dc79b050e7c25e3d4f309326e82b
claims:
  - says: The Map tab draws a dot per activity in the sport's colour, clusters dots when they are close, fades them over a year, and draws tracks from zoom 11.
    proof: src/features/maps/lib/regionalMapLayerSpecs.ts
  - says: The map's filters are sport chips, a period, date, distance, duration and climb sliders, and a name search that lists five at most.
    proof: src/features/maps/lib/mapPeriod.ts
  - says: Map layers turns on 3D, Activities, Sections, Heatmap and Routes, and holds fit all activities.
    proof: src/features/maps/components/MapLayersMenu.tsx
  - says: Sections appear on their own from zoom 13 and go below zoom 11 until you switch them yourself.
    proof: src/features/maps/hooks/useSectionAutoToggle.ts
  - says: With the heatmap on, tapping bare map from zoom 11 lists the activities under the tap, grouped by route and section.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/under_point.rs
  - says: At most 500 activities are listed under a tap and 100 tracks are drawn.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/under_point.rs
  - says: The raised filters' Apply to heatmap switch decides whether the filter also narrows the heatmap and what a tap under it lists.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/tiles/kept.rs
---

De tab **{{label navigation.map}}** toont al je activiteiten op één kaart.

{{walk tab-map}}

## Wat je ziet

Elke activiteit is een stip in de kleur van zijn sport, dus een hardlooprondje en een fietsrondje zien er anders uit. Stippen dicht bij elkaar vormen één groep met een aantal. Een stip vervaagt met de leeftijd, van volle kleur voor een recente tot ongeveer een derde voor een van een jaar of ouder. Zoom in tot ongeveer de breedte van een stad en tracks worden getekend. De kaart opent op alle tijd en waar je hem liet.

## Filters

Het blad onderaan heeft twee hoogtes. Omlaag toont het sportchips met aantallen, de periode en een telregel. Omhoog, met **{{label mapScreen.showFilters}}**, komen er een zoekveld voor namen en schuiven voor datum, afstand, duur en hoogtemeters bij. Een schuif verplaatst het filter zodra je een handvat loslaat. **{{label mapScreen.applyFilterToHeatmap}}** bepaalt of het filter ook de heatmap beperkt. Aan toont de heatmap alleen de activiteiten die het filter houdt. Uit toont de heatmap de hele bibliotheek terwijl de stippen en tracks het filter nog volgen. De schakelaar is gedimd, met de reden, zolang de heatmap onder Instellingen uit staat of verborgen is in **{{label maps.layers}}**.

Als routeherkenning aan staat en de bibliotheek een route of sectie heeft, eindigt de periodebalk met **{{label settings.routesAndSections}}**, dat de lijst met routes opent.

- **Periode:** alle tijd, dit jaar, zes maanden, drie maanden, een maand, een week.
- **Datum:** een eigen bereik van dagen, dat de periodeknop dan noemt. Opnieuw een periode kiezen vervangt het.
- **Afstand en duur:** een laag en een hoog uiteinde, van de kortste tot de langste van de gekozen sporten. Afstand is in mijlen bij een imperiale instelling.
- **Hoogtemeters:** de knop Hoogtemeters biedt Totaal en Per km (Per mijl bij imperiale eenheden) over één balk, zoals de feed, en de twee combineren. Een activiteit zonder stijging, of onder een kilometer bij Per km, wordt weggelaten zolang de balk is ingesteld. Het onderste blad noemt een ingestelde stijging en wist hem samen met de andere verborgen filters. De knop ontbreekt als geen enkele activiteit een stijging heeft.
- **Naam:** hooguit vijf resultaten. Kies er een en de kaart gaat ernaartoe en opent zijn popup.

De telregel leest als "40 activiteiten · 38 op de kaart". Tik erop om te zien hoeveel er geen gps hebben en hoeveel er nog worden gedownload. <!-- figure: an example of the count line, not a stored figure -->

## Lagen

**{{label maps.layers}}** opent met Licht, Donker en Satelliet naast elkaar, en één tik stelt de kaartstijl in die je wilt. Satelliet is grijs als je offline bent. Daaronder zet het 3D-terrein, Activiteiten, Secties, Heatmap en Routes aan of uit, elk met een legenda van wat zijn kleuren betekenen. Het bevat ook **{{label maps.fitAll}}**. Routes staan eerst uit. Activiteiten, de heatmap en routes worden tussen bezoeken onthouden. Secties en 3D niet.

{{walk map-layers}}

Secties gaan zelf aan als je dichtbij inzoomt en uit als je uitzoomt, tot je ze zelf schakelt. Ze hebben routeherkenning nodig.

De andere ronde knoppen springen eenmalig naar waar je bent en zetten een gedraaide kaart recht. 3D-terrein kantelt de kaart waar je naar kijkt.

## Op de kaart tikken

- Een groep zoomt in op wat hij bevat.
- Stippen op dezelfde plek waaieren uit.
- Een activiteit, een sectie of een route opent een popup. Liggen er meerdere secties onder de tik, dan wordt je gevraagd welke.

## Wat er onder een punt langskomt

Met de heatmap aan tik je op kale kaart, als je ver genoeg bent ingezoomd om tracks te tekenen, en Veloq toont wat daar is geweest. Het blad heet **{{label mapScreen.underPoint}}** en groepeert de activiteiten per route, per sectie en "niet in een route". Bij twee soorten groepen kiest een filter er een. Kies een groep en zijn tracks worden getekend, en een pijl opent de route of sectie.

Het blad toont hooguit 500 activiteiten en tekent hooguit 100 tracks, en zegt "van" als het er minder tekende dan het vond. Waar de tik landt telt voor een kleine afstand eromheen, dus een tik naast de weg vindt nog steeds de weg. <!-- figure: the limits in persistence/under_point.rs -->

## De heatmap

Zet hem aan via de lagen, of zet hem uit en wis zijn tegels onder Instellingen, Kaarten. Hij wordt op je telefoon getekend uit je eigen tracks. Hoe, en wat de kleuren betekenen, staat in [de heatmap](../../maps-and-charts/advanced/the-heatmap/). Kaartstijlen, satelliet en 3D staan in [kaartstijlen en satellietdekking](../../maps-and-charts/advanced/map-styles-and-satellite/) en [3D-terrein](../../maps-and-charts/advanced/terrain-3d/). Kaarten die je hebt bekeken blijven bewaard voor offlinegebruik: [offlinekaarten](../../maps-and-charts/advanced/offline-maps/).
