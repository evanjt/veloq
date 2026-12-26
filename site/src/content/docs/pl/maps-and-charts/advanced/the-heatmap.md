---
title: "Mapa cieplna"
description: "Jak twoje ślady zamieniają się w ciepło, co ukrywa aktywność przed mapą i ile kosztuje jej trzymanie."
sidebar:
  order: 1
translatedFrom: c25a1f3341f6f4b2b6bfa9adbbb54398188d0e02
claims:
  - says: The heatmap is drawn on the phone from stored GPS tracks, by a background pass that starts whenever a track is stored, changed or removed.
    proof: src/features/maps/lib/heatmapTiles.ts
  - says: A tile's heat is one of five steps, and the step edges on the normalised intensity are 0.15, 0.35, 0.6 and 0.85, with a value on an edge in the step below it.
    proof: modules/veloqrs/rust/veloqrs/src/heatmap/raster.rs#STEP_EDGES
  - says: Deeper zooms lay fewer passes over a pixel, so they reach full heat sooner.
    proof: modules/veloqrs/rust/veloqrs/src/heatmap/raster.rs#exposure_for_zoom
  - says: The tile set is drawn once and each base map gets it in its own colours, light, dark or satellite, and the satellite base also gets a one-pixel halo around heat.
    proof: modules/veloqrs/rust/veloqrs/src/heatmap/raster.rs#HeatmapBase
  - says: The pass draws every zoom the whole library needs up to a limit, and deeper tiles are drawn when the map asks for one.
    proof: modules/veloqrs/rust/veloqrs/src/heatmap/raster.rs#HeatmapConfig
  - says: A hidden activity is left out of the pass, and stays in every list, statistic and section.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/tiles/mod.rs#heatmap_hidden
  - says: The Settings list of hidden activities shows each one with a Show action.
    proof: src/features/settings/components/HeatmapHiddenList.tsx#HeatmapHiddenList
  - says: An activity's overflow menu hides it from the heatmap or shows it again.
    proof: src/features/activity/components/ActivityOverflowMenu.tsx
  - says: Turning the heatmap off stops the work in progress and deletes the tiles, and turning it on starts it again; the switch shows what the tiles use.
    proof: src/features/settings/components/HeatmapRow.tsx#HeatmapRow
  - says: A tap on the heatmap lists the activities, routes and sections that pass under that point.
    proof: src/features/maps/lib/underPointSheet.ts
---

Mapa cieplna to każda zapisana aktywność nałożona na jedną mapę, jaśniejsza tam, gdzie bywasz częściej. Jest rysowana na telefonie z twoich własnych śladów i nigdzie nie wychodzi.

{{diagram activity-on-heatmap}}

## Jak rysowane jest ciepło

Przebieg w tle rysuje mapę cieplną jako kafelki mapy. Startuje sam za każdym razem, gdy ślad zostanie zapisany, zmieniony albo usunięty, więc nigdy o niego nie prosisz. Każda linia, którą przejechałeś, jest układana w kafelkach, a tam, gdzie linie się nakładają, ciepło się sumuje.

Ciepło piksela jest potem sortowane do jednego z pięciu stopni, od najmniejszej liczby przejazdów do największej. Stopnie są odcięte przy 0,15, 0,35, 0,6 i 0,85 pełnego ciepła, a wartość, która wypada dokładnie na granicy, należy do niższego stopnia. Ile przejazdów trzeba, żeby dojść do pełnego ciepła, zależy od przybliżenia: z bliska mniej linii trafia w piksel, więc nasyca się szybciej.

Kafelki są rysowane raz. Każda mapa bazowa dostaje je we własnych kolorach, więc mapa cieplna czyta się na mapie jasnej, ciemnej i na zdjęciach satelitarnych, a na zdjęciach ciepło dostaje dodatkowo jednopikselową poświatę. Przebieg rysuje przybliżenia, których potrzebuje cała biblioteka. Najgłębsze kafelki to większość drzewa, więc rysuje się je wtedy, gdy mapa o któryś poprosi, a nie wszystkie z góry.

## Ukrywanie aktywności

Aktywność, której nie chcesz na mapie cieplnej, na przykład dojazd spod własnych drzwi, możesz ukryć. Menu dodatkowe aktywności ma **{{label activityDetail.hideFromHeatmap}}** i **{{label activityDetail.showOnHeatmap}}**. Ukrycie zostawia aktywność w feedzie, w statystykach i w odcinkach. Pomija ją tylko mapa cieplna, a następny przebieg rysuje kafelki bez niej.

Każda ukryta aktywność jest wymieniona pod **{{label settings.heatmapHiddenTitle}}** w ustawieniach Map, z **{{label settings.heatmapHiddenShow}}** obok, więc wybór da się cofnąć bez otwierania aktywności.

## Przełącznik i jego koszt

Wiersz **{{label settings.heatmapGeneration}}** w ustawieniach Map włącza i wyłącza mapę cieplną. Gdy jest włączona, wiersz mówi, ile miejsca zajmują kafelki. Wyłączenie zatrzymuje każde trwające rysowanie i usuwa kafelki, żeby zwolnić miejsce. Włączenie uruchamia przebieg od nowa.

{{walk settings-maps}}

## Czytanie jej na mapie

Menu warstw mapy, **{{label maps.layerHeatmap}}**, pokazuje albo ukrywa mapę cieplną na mapie. Stuknięcie punktu na mapie cieplnej otwiera arkusz z aktywnościami, trasami i odcinkami, które przez niego przechodzą.
