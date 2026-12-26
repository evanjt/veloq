---
title: Kaartstijlen en satellietdekking
description: "Wat Licht, Donker, Satelliet en Slim tekenen, en waarom beelden in sommige landen scherp zijn en in andere niet."
sidebar:
  order: 2
translatedFrom: 3729ae6b43bcf6fe0d99545809063e5859d2c19a
claims:
  - says: The map styles are light, dark and satellite, and the choice may also be Smart; each activity type can override the default.
    proof: src/features/maps/components/mapStyles.ts#MapStyleChoice
  - says: Smart draws imagery only when the phone is online and a regional survey covers the ground, and draws the fallback map everywhere else.
    proof: src/features/maps/lib/drawnMapStyle.ts#drawnMapStyle
  - says: The fallback is the theme's own map unless Light or Dark is chosen, and it is offered only while some choice is Smart.
    proof: src/features/settings/components/MapsSection.tsx#MapsSection
  - says: Satellite imagery is never kept on the phone, so a Satellite choice offline draws the theme's map.
    proof: src/features/maps/lib/drawnMapStyle.ts#drawnMapStyle
  - says: Imagery is asked of regional providers first, each answering only the tiles inside its own boxes and zoom range, and a global layer with no box answers everywhere.
    proof: modules/veloqrs/rust/veloqrs/src/basemap/composite.rs#candidates
  - says: Imagery counts as sharp where any regional provider's box shares ground with the map, and the global layer does not count.
    proof: modules/veloqrs/rust/veloqrs/src/basemap/composite.rs#imagery_sharp
  - says: The global layer loses detail past tile zoom 14.
    proof: modules/veloqrs/rust/veloqrs/src/basemap/composite.rs#SATELLITE_COMPOSITE
  - says: A provider that answers a tile with a known blank picture where it has no imagery is treated as having no tile, and the next provider is asked.
    proof: modules/veloqrs/rust/veloqrs/src/basemap/composite.rs#BlankTile
  - says: A global map settles Smart once, from the ground it first opens on, and does not change style as you pan.
    proof: src/features/maps/hooks/useOpenImagerySharp.ts#useOpenImagerySharp
  - says: The regional providers are national or state aerial surveys, such as swisstopo, IGN, NAIP, and the German Länder, and the global layer is Sentinel-2 cloudless.
    proof: src/features/maps/styles/satelliteSources.ts#SATELLITE_SOURCES
  - says: Each source's credit is shown on the map and in full on the licences screen.
    proof: src/features/maps/lib/mapSourceCredits.ts#MAP_SOURCE_CREDITS
---

Onder {{label navigation.settings}}, {{label settings.maps}}, kiest **{{label settings.defaultStyle}}** wat een kaart tekent: de lichte kaart, de donkere kaart, satellietbeelden of **{{label settings.smartSatellite}}**. Met **{{label settings.customiseByActivity}}** krijgt één activiteitstype een andere stijl of een andere 3D-instelling dan de rest.

{{walk settings-maps}}

## Wat elke stijl tekent

Licht en Donker zijn de vectorkaart: wegen, water en labels die de telefoon zelf tekent uit tegels. {{label settings.satellite}} is luchtfotografie. **{{label settings.smartSatellite}}** is allebei: beelden waar die scherp zijn, de vectorkaart waar dat niet zo is.

## Waarom beelden ergens scherp zijn

Geen enkele aanbieder heeft scherpe foto's van de hele wereld. Veloq vraagt er meerdere.

- **Regionale aanbieders** zijn nationale of staatsluchtopnames, zoals swisstopo voor Zwitserland, IGN voor Frankrijk, NAIP voor de Verenigde Staten en de opnames van meerdere Duitse deelstaten en andere landen. Elk antwoordt alleen voor grond binnen zijn eigen vakken en zoomniveaus. De app zet ze in een volgorde die zegt wie bovenop tekent waar twee elkaar overlappen.
- **De wereldwijde laag** zijn Sentinel-2 cloudless-beelden. Die antwoordt overal en verliest detail voorbij tegelzoom 14, dus van dichtbij is het een waas.

Een tegel wordt gevraagd aan de regionale aanbieder die die grond heeft. Het gebied van een aanbieder is een rechthoek over een land dat geen rechthoek is. Bij een grens kan hij dus antwoorden met een plaatje dat hij bewaart voor "hier geen beelden". Veloq kent die plaatjes, ziet er geen tegel in en vraagt de volgende aanbieder.

## Wat Slim doet

{{diagram map-picks-satellite}}

Slim is "beelden alleen als ze scherp zijn". Beelden worden getekend als de telefoon online is en een regionale aanbieder de grond dekt die de kaart toont. Overal elders tekent de terugvalkaart, en de instelling **{{label settings.smartFallback}}** zegt welke dat is: **{{label settings.smartFallbackTheme}}** volgt het lichte of donkere thema van de app, of je zet hem vast op {{label settings.light}} of {{label settings.dark}}. Die instelling verschijnt alleen als een keuze op Slim staat.

Scherpte wordt gevraagd voor de grond die de kaart toont. De kaart van een activiteit kijkt naar de route. De kaart van alles vraagt het één keer, voor de grond waarop hij als eerste opent, en houdt dat antwoord. De stijl verandert dus niet onder je vingers als je verschuift.

## Satelliet offline

Beelden worden nooit op de telefoon bewaard. Offline valt er niets te tekenen, dus een kaart op Satelliet tekent in plaats daarvan de vectorkaart van het thema. Je keuze blijft staan en de beelden komen terug zodra de verbinding terug is. De vectorkaart wordt wel bewaard, daarom springt die in. Zie [Offline kaarten](../offline-maps/).

## Bronvermelding

Elke bron vraagt om vermelding. De kaart toont een korte vermelding van de bron die hij tekent, en het scherm met licenties heeft elke volledige vermelding en licentie.
