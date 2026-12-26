---
title: Kortstile og satellitdækning
description: Hvad Lys, Mørk, Satellit og Smart hver især tegner, og hvorfor billederne er skarpe i nogle lande og ikke i andre.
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

Under {{label navigation.settings}}, {{label settings.maps}} vælger **{{label settings.defaultStyle}}**, hvad et kort tegner: det lyse kort, det mørke kort, satellitbilleder eller **{{label settings.smartSatellite}}**. Med **{{label settings.customiseByActivity}}** kan én aktivitetstype bruge en anden stil eller en anden 3D-indstilling end resten.

{{walk settings-maps}}

## Hvad hver stil tegner

Lys og Mørk er vektorkortet: veje, vand og tekster, tegnet på telefonen ud fra fliser. {{label settings.satellite}} er luftfotos. **{{label settings.smartSatellite}}** er begge dele: billeder, hvor de er skarpe, og vektorkortet, hvor de ikke er.

## Hvorfor billederne er skarpe nogle steder

Ingen enkelt leverandør har skarpe fotos af hele verden. Veloq spørger flere.

- **Regionale leverandører** er nationale eller delstatslige luftfotoundersøgelser, for eksempel swisstopo for Schweiz, IGN for Frankrig, NAIP for USA og undersøgelser fra flere tyske delstater og andre lande. Hver af dem svarer kun for jord inden for sine egne felter og zoomniveauer, og appen lister dem i en rækkefølge, der afgør, hvilken der tegnes øverst, hvor to overlapper.
- **Det globale lag** er Sentinel-2-billeder uden skyer. Det svarer overalt, men mister detaljer ud over flisezoom 14, så tæt på er det udtværet.

En flise bliver bedt om hos den regionale leverandør, der dækker det område. En leverandørs område er et rektangel lagt over et land, som ikke er et rektangel, så tæt på en grænse kan den svare med et billede, den har liggende til "ingen billeder her". Veloq kender de billeder, behandler et sådant som ingen flise og spørger den næste leverandør.

## Hvad Smart gør

{{diagram map-picks-satellite}}

Smart betyder "kun billeder, når de er skarpe". Billeder tegnes, når telefonen er online, og en regional leverandør dækker det område, kortet viser. Andre steder tegnes reservekortet, og indstillingen **{{label settings.smartFallback}}** siger hvilket: **{{label settings.smartFallbackTheme}}** følger appens lyse eller mørke tema, eller du kan låse den til {{label settings.light}} eller {{label settings.dark}}. Indstillingen vises kun, mens et valg er Smart.

Skarpheden spørges der om for det område, kortet viser. En aktivitets kort spørger om dens rute. Kortet over alt spørger én gang om det område, det først åbner på, og beholder svaret, så stilen ikke skifter under fingrene, mens du panorerer.

## Satellit uden forbindelse

Billeder gemmes aldrig på telefonen. Uden forbindelse er der intet at tegne, så et kort sat til Satellit tegner i stedet temaets vektorkort. Dit valg er urørt, og billederne vender tilbage, når forbindelsen gør. Vektorkortet bliver gemt, og derfor er det det, der træder ind. Se [Offlinekort](../offline-maps/).

## Kildeangivelser

Hver kilde beder om at blive krediteret. Kortet viser en kort kildeangivelse for den kilde, det tegner, og licensskærmen har hver fulde kildeangivelse og licens.
