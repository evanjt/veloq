---
title: "Mapa"
description: "Wszystkie aktywności na jednej mapie, jej filtry i warstwy, co robi stuknięcie i co przechodzi pod punktem."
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

Karta **{{label navigation.map}}** pokazuje wszystkie twoje aktywności na jednej mapie.

{{walk tab-map}}

## Co widzisz

Każda aktywność to kropka w kolorze jej sportu, więc pętla biegowa i kolarska wyglądają inaczej. Kropki blisko siebie łączą się w jedną z liczbą. Kropka blednie z wiekiem, od pełnego koloru dla świeżej do około jednej trzeciej dla starej o rok lub więcej. Przybliż do mniej więcej szerokości miasta, a rysowane są ślady. Mapa otwiera się na całym czasie i tam, gdzie ją zostawiłeś.

## Filtry

Arkusz na dole ma dwie wysokości. Opuszczony pokazuje chipy sportów z liczbami, okres i linię z liczbą. Podniesiony, przez **{{label mapScreen.showFilters}}**, dodaje wyszukiwanie po nazwie i suwaki daty, dystansu, czasu i podjazdu. Suwak przesuwa filtr dopiero po puszczeniu uchwytu. **{{label mapScreen.applyFilterToHeatmap}}** ustawia, czy filtr zawęża też mapę cieplną. Włączone: mapa cieplna pokazuje tylko aktywności, które filtr zostawia. Wyłączone: mapa cieplna pokazuje całą bibliotekę, a kropki i ślady nadal idą za filtrem. Przełącznik jest przyciemniony, z powodem, gdy mapa cieplna jest wyłączona w Ustawieniach albo ukryta w **{{label maps.layers}}**.

Gdy dopasowywanie tras jest włączone, a w bibliotece jest trasa lub odcinek, wiersz okresu kończy się przyciskiem **{{label settings.routesAndSections}}**, który otwiera listę Tras.

- **Okres:** cały czas, ten rok, sześć miesięcy, trzy miesiące, miesiąc, tydzień.
- **Data:** własny zakres dni, który przycisk okresu potem nazywa. Ponowny wybór okresu go zastępuje.
- **Dystans i czas:** dolny i górny koniec, obejmujące najkrótszy i najdłuższy z wybranych sportów. Dystans jest w milach przy ustawieniu imperialnym.
- **Podjazd:** przycisk Podjazd daje Łącznie i Na km (Na milę przy jednostkach imperialnych) na jednym pasku, tak jak w kanale, i oba się łączą. Aktywność bez podjazdu albo krótsza niż kilometr dla Na km jest pomijana, dopóki pasek jest ustawiony. Opuszczony arkusz nazywa ustawiony podjazd i czyści go razem z innymi ukrytymi filtrami. Przycisku nie ma, gdy żadna aktywność nie ma podjazdu.
- **Nazwa:** najwyżej pięć dopasowań. Wybierz jedno, a mapa przesunie się do niego i otworzy jego okienko.

Linia z liczbą czyta się jak „40 aktywności · 38 na mapie”. Stuknij ją, żeby zobaczyć, ile nie ma GPS, a ile jeszcze się pobiera. <!-- figure: an example of the count line, not a stored figure -->

## Warstwy

**{{label maps.layers}}** otwiera się ze stylami Jasny, Ciemny i Satelita obok siebie, a jedno stuknięcie ustawia styl mapy, jaki chcesz. Satelita jest wyszarzony offline. Pod spodem włącza i wyłącza teren 3D, Aktywności, Odcinki, Mapę cieplną i Trasy, każde z kluczem do tego, co znaczą jego kolory. Zawiera też **{{label maps.fitAll}}**. Trasy zaczynają wyłączone. Aktywności, mapa cieplna i trasy są pamiętane między wizytami. Odcinki i 3D nie są.

{{walk map-layers}}

Odcinki włączają się same, gdy mocno przybliżysz, i wyłączają, gdy oddalisz, dopóki sam ich nie przełączysz. Wymagają włączonego dopasowywania tras.

Pozostałe okrągłe przyciski skaczą raz do miejsca, w którym jesteś, i prostują obróconą mapę. Teren 3D przechyla mapę, na którą patrzysz.

## Stukanie w mapę

- Skupisko przybliża do tego, co zawiera.
- Kropki w tym samym miejscu rozchodzą się wachlarzem.
- Aktywność, odcinek albo trasa otwiera okienko. Gdy pod stuknięciem leży kilka odcinków, jesteś pytany, który.

## Co przechodzi pod punktem

Przy włączonej mapie cieplnej stuknij pustą mapę, gdy jesteś przybliżony na tyle, że rysują się ślady, a Veloq wylicza, co tam było. Arkusz ma nagłówek **{{label mapScreen.underPoint}}** i grupuje aktywności według trasy, według odcinka i „poza trasą”. Przy dwóch rodzajach grup filtr wybiera jeden. Wybierz grupę, a jej ślady zostaną narysowane, a strzałka otwiera trasę albo odcinek.

Arkusz wylicza najwyżej 500 aktywności i rysuje najwyżej 100 śladów, i mówi „z”, gdy narysował mniej, niż znalazł. Miejsce stuknięcia liczy się z niewielką odległością wokół, więc stuknięcie obok drogi nadal znajdzie drogę. <!-- figure: the limits in persistence/under_point.rs -->

## Mapa cieplna

Włącz ją w warstwach albo wyłącz i usuń jej kafelki w Ustawieniach, Mapy. Jest rysowana na twoim telefonie z twoich własnych śladów. Jak i co znaczą kolory, jest w [mapie cieplnej](../../maps-and-charts/advanced/the-heatmap/). Style map, satelita i 3D są w [stylach map i zasięgu satelity](../../maps-and-charts/advanced/map-styles-and-satellite/) i [terenie 3D](../../maps-and-charts/advanced/terrain-3d/). Mapy, które oglądałeś, zostają do użytku offline: [mapy offline](../../maps-and-charts/advanced/offline-maps/).
