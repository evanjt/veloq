---
title: "Style map i zasięg satelity"
description: "Co rysują Jasna, Ciemna, Satelita i Smart oraz dlaczego zdjęcia są ostre w jednych krajach, a w innych nie."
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

W {{label navigation.settings}}, {{label settings.maps}}, **{{label settings.defaultStyle}}** wybiera, co rysuje mapa: mapę jasną, ciemną, zdjęcia satelitarne albo **{{label settings.smartSatellite}}**. **{{label settings.customiseByActivity}}** pozwala jednemu typowi aktywności używać innego stylu albo innego ustawienia 3D niż reszta.

{{walk settings-maps}}

## Co rysuje każdy styl

Jasna i Ciemna to mapa wektorowa: drogi, woda i etykiety rysowane na telefonie z kafelków. {{label settings.satellite}} to zdjęcia lotnicze. **{{label settings.smartSatellite}}** to jedno i drugie: zdjęcia tam, gdzie są ostre, mapa wektorowa tam, gdzie nie są.

## Dlaczego zdjęcia są gdzieś ostre

Żaden pojedynczy dostawca nie ma ostrych zdjęć całego świata. Veloq pyta kilku.

- **Dostawcy regionalni** to krajowe albo stanowe przeloty lotnicze, na przykład swisstopo dla Szwajcarii, IGN dla Francji, NAIP dla Stanów Zjednoczonych oraz przeloty kilku krajów związkowych Niemiec i innych państw. Każdy odpowiada tylko za teren w swoich prostokątach i zakresach przybliżenia, a aplikacja ustawia ich w kolejności, która mówi, który rysuje się na wierzchu, gdy dwa się nakładają.
- **Warstwa globalna** to zdjęcia Sentinel-2 cloudless. Odpowiada wszędzie, ale traci szczegóły powyżej przybliżenia kafelków 14, więc z bliska jest rozmazana.

Kafelek jest pobierany od tego dostawcy regionalnego, który ma dany teren. Obszar dostawcy to prostokąt nałożony na kraj, który prostokątem nie jest, więc przy granicy może odpowiedzieć obrazkiem, który trzyma na okoliczność „tu nie ma zdjęć”. Veloq zna te obrazki, traktuje taki jak brak kafelka i pyta następnego dostawcę.

## Co robi Smart

{{diagram map-picks-satellite}}

Smart to „zdjęcia tylko wtedy, gdy są ostre”. Zdjęcia są rysowane, gdy telefon jest online, a dostawca regionalny pokrywa teren pokazany na mapie. Gdzie indziej rysowana jest mapa zapasowa, a którą, mówi ustawienie **{{label settings.smartFallback}}**: **{{label settings.smartFallbackTheme}}** idzie za jasnym albo ciemnym motywem aplikacji, albo możesz ją przypiąć do {{label settings.light}} lub {{label settings.dark}}. To ustawienie pojawia się tylko wtedy, gdy któryś wybór to Smart.

Ostrość sprawdzana jest dla terenu, który pokazuje mapa. Mapa aktywności pyta o jej trasę. Mapa wszystkiego pyta raz, o teren, na którym się otwiera, i zapamiętuje odpowiedź, więc styl nie zmienia się pod palcami, gdy przesuwasz mapę.

## Satelita offline

Zdjęcia nigdy nie są trzymane na telefonie. Offline nie ma co rysować, więc mapa ustawiona na Satelitę rysuje zamiast tego mapę wektorową motywu. Twój wybór zostaje nietknięty, a zdjęcia wracają razem z połączeniem. Mapa wektorowa jest trzymana, dlatego to ona zastępuje zdjęcia. Zobacz [Mapy offline](../offline-maps/).

## Informacje o autorach

Każde źródło prosi o podanie autora. Mapa pokazuje krótką informację o źródle, które rysuje, a ekran licencji ma każdą pełną informację i licencję.
