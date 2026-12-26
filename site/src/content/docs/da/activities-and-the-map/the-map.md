---
title: Kortet
description: Alle aktiviteter på ét kort, dets filtre og lag, hvad et tryk gør, og hvad der er passeret under et punkt.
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

Fanen **{{label navigation.map}}** viser alle dine aktiviteter på ét kort.

{{walk tab-map}}

## Hvad du ser

Hver aktivitet er en prik i sportens farve, så en løberunde og en cykelrunde ser forskellige ud. Prikker tæt på hinanden samles i én med et antal. En prik falmer med alderen, fra fuld farve for en nylig til omkring en tredjedel for en, der er et år gammel eller ældre. Zoom ind til omtrent en bys bredde, så bliver sporene tegnet. Kortet åbner på al tid og dér, hvor du slap.

## Filtre

Arket nederst har to højder. Sænket viser det sportschips med antal, perioden og en tællelinje. Hævet, med **{{label mapScreen.showFilters}}**, tilføjer det en navnesøgning og skydere for dato, distance, varighed og stigning. En skyder flytter filteret, når du slipper et håndtag. **{{label mapScreen.applyFilterToHeatmap}}** bestemmer, om filteret også indsnævrer heatmappet. Når den er slået til, viser heatmappet kun de aktiviteter, filteret beholder. Når den er slået fra, viser heatmappet hele biblioteket, mens prikker og spor stadig følger filteret. Kontakten er nedtonet, med årsagen, mens heatmappet er slået fra under Indstillinger eller skjult i **{{label maps.layers}}**.

Når rutematchning er slået til, og biblioteket har en rute eller strækning, ender periodelinjen med **{{label settings.routesAndSections}}**, som åbner listen med ruter.

- **Periode:** al tid, i år, seks måneder, tre måneder, en måned, en uge.
- **Dato:** et selvvalgt interval af dage, som periodeknappen så navngiver. Vælger du en periode igen, erstatter den det.
- **Distance og varighed:** en lav og en høj ende, der spænder over den korteste og længste af de valgte sportsgrene. Distance er i miles ved en imperial indstilling.
- **Climb:** knappen Climb giver Total og Per km (Per mile ved imperiale enheder) over én bjælke, som i feedet, og de to kombineres. En aktivitet uden stigning, eller under en kilometer for Per km, bliver udeladt, mens bjælken er sat. Det sænkede ark nævner en sat stigning og rydder den sammen med de andre skjulte filtre. Knappen er der ikke, når ingen aktivitet har en stigning.
- **Navn:** højst fem match. Vælg et, så flytter kortet til det og åbner dets popup.

Tællelinjen lyder som "40 activities · 38 on the map". Tryk på den for at se, hvor mange der ikke har GPS, og hvor mange der stadig downloades. <!-- figure: an example of the count line, not a stored figure -->

## Lag

**{{label maps.layers}}** åbner med Light, Dark og Satellite side om side, og ét tryk vælger den kortstil, du vil have. Satellite er nedtonet uden net. Derunder slår den 3D-terræn, Activities, Sections, Heatmap og Routes til eller fra, hver med en forklaring på, hvad farverne betyder. Den rummer også **{{label maps.fitAll}}**. Ruter starter slået fra. Aktiviteter, heatmappet og ruter huskes fra besøg til besøg. Strækninger og 3D gør ikke.

{{walk map-layers}}

Strækninger slår sig selv til, når du zoomer tæt ind, og fra, når du zoomer ud, indtil du selv slår dem til eller fra. De kræver, at rutematchning er slået til.

De andre runde knapper hopper én gang til dér, hvor du er, og retter et drejet kort op. 3D-terræn vipper det kort, du kigger på.

## Tryk på kortet

- En klynge zoomer ind på det, den rummer.
- Prikker på samme sted breder sig ud.
- En aktivitet, en strækning eller en rute åbner en popup. Når flere strækninger ligger under trykket, bliver du spurgt, hvilken.

## Hvad der er passeret under et punkt

Med heatmappet slået til kan du trykke på bart kort, når du er zoomet så langt ind, at sporene tegnes, og Veloq viser, hvad der har været der. Arket har overskriften **{{label mapScreen.underPoint}}** og grupperer aktiviteterne efter rute, efter strækning og "ikke i en rute". Med to slags grupper vælger et filter den ene. Vælg en gruppe, så bliver dens spor tegnet, og en pil åbner ruten eller strækningen.

Arket viser højst 500 aktiviteter og tegner højst 100 spor, og siger "of", når det tegnede færre, end det fandt. Det sted, du trykker, tæller med en lille afstand rundt om, så et tryk ved siden af vejen stadig finder vejen. <!-- figure: the limits in persistence/under_point.rs -->

## Heatmappet

Slå det til fra lagene, eller slå det fra og slet dets fliser under Indstillinger, Kort. Det tegnes på din telefon ud fra dine egne spor. Hvordan, og hvad farverne betyder, står i [heatmappet](../../maps-and-charts/advanced/the-heatmap/). Kortstile, satellit og 3D står i [kortstile og satellitdækning](../../maps-and-charts/advanced/map-styles-and-satellite/) og [3D-terræn](../../maps-and-charts/advanced/terrain-3d/). Kort, du har set på, bliver gemt til brug offline: [offlinekort](../../maps-and-charts/advanced/offline-maps/).
