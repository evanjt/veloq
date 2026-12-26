---
title: "Mapy offline"
description: "Co telefon trzyma, żeby mapa rysowała się bez połączenia, ile może trzymać i co robi, gdy kafelka nie ma."
sidebar:
  order: 4
translatedFrom: a75667e8a9a4b91f948628acf2616242d38b4538
claims:
  - says: Every map tile goes through one tile store on the phone, which can size it, evict from it and pre-seed it.
    proof: modules/veloqrs/rust/veloqrs/src/basemap/mod.rs
  - says: The store holds ordinary tiles as they are browsed and a pinned base fetched around where your activities are, and a full store drops the least recently read ordinary tiles first.
    proof: modules/veloqrs/rust/veloqrs/src/basemap/store.rs#put_inner
  - says: The pinned base is the low zooms around the bounds of your own activities, fetched after a sync stores a track, and costs at most the ground budget.
    proof: modules/veloqrs/rust/veloqrs/src/basemap/preseed.rs#GROUND_BUDGET_BYTES
  - says: The switch that keeps the base is on until turned off, and with it off, or with 3D terrain off for every activity type, a sync fetches no ground or height tiles.
    proof: modules/veloqrs/rust/veloqrs/src/basemap/preseed.rs#allowed_passes
  - says: The two lowest zooms of the world are carried inside the app, outside the store, its limit and its eviction.
    proof: modules/veloqrs/rust/veloqrs/src/basemap/bundled.rs
  - says: The tile limit has a short list of choices and an installed value off the list is moved to the nearest choice at or below it.
    proof: src/features/maps/lib/tileCacheBudget.ts#clampTileCacheBudgetMb
  - says: A tile host that answered 404 for a tile is not asked again for that tile or any under it, and a timeout or a server error is asked again.
    proof: modules/veloqrs/rust/veloqrs/src/basemap/notfound.rs
  - says: Satellite imagery and the 3D height tiles are not kept in caches of their own; offline the map falls back to the vector basemap.
    proof: src/features/maps/lib/tileCacheBudget.ts#LEGACY_SATELLITE_CACHE
  - says: Heatmap tiles are drawn from your tracks and kept apart from the map tile store.
    proof: src/features/maps/lib/heatmapTiles.ts
---

Veloq rysuje mapy z kafelków. Kafelek to mały kwadrat mapy pobrany z hosta kafelków. Ta strona mówi, które kafelki telefon trzyma i co robi bez połączenia.

## Co jest trzymane

Wszystkie kafelki map przechodzą przez jeden magazyn na telefonie, w dwóch rodzajach.

- **Kafelki, które oglądałeś.** Przesuń mapę gdzieś, a jej kafelki zostaną zachowane na następny raz.
- **Baza wokół twoich aktywności.** Gdy synchronizacja zapisze ślad, aplikacja pobiera niskie przybliżenia wokół miejsc, w których byłeś, i je przypina. Przypięty kafelek odpada jako ostatni. Telefon, który się zsynchronizował, a potem stracił połączenie, ma więc nadal mapę terenu, po którym jeździłeś, a przypadkowe przesunięcie gdzie indziej zostaje wyrzucone dużo wcześniej.

Baza ma limit {{fact maps.groundSeedMb}} MB. Dwa najniższe przybliżenia świata w ogóle nie są w magazynie: są wbudowane w aplikację, więc świat najszerzej ujęty nadal rysuje linie brzegowe. Nie liczą się do limitu i nigdy nie są usuwane.

{{diagram map-tile-answered}}

## Limit

**{{label settings.tileCacheLimit}}** to najwięcej, ile może zająć magazyn. Do wyboru jest {{fact maps.tileBudgetChoicesMb}} MB, a domyślnie {{fact maps.tileBudgetDefaultMb}} MB. Gdy magazyn jest pełny, najpierw odpadają kafelki czytane najdawniej, a przypięta baza na końcu. Telefon z wartością, której lista już nie oferuje, jest przesuwany do największego wyboru, który jej nie przekracza, a ten z wartością, która nigdy nie była limitem, dostaje domyślną. Wiersz pokazuje, ile limitu jest zajęte.

**{{label settings.tileCacheKeepAreas}}**, pod limitem, decyduje, czy synchronizacja w ogóle pobiera bazę. Domyślnie jest włączone. Wyłączenie zatrzymuje nowe pobrania kafelków terenu i wysokości. Kafelki, które już są zachowane, zostają, dopóki limit ich nie wyrzuci. Kafelki wysokości czekają też wtedy, gdy 3D terenu jest wyłączone dla każdego typu aktywności.

## Czego nie trzymamy

Zdjęcia satelitarne nie są trzymane, więc offline ich nie ma, a ani zdjęcia, ani kafelki wysokości 3D nie mają własnej pamięci podręcznej. Offline mapa ustawiona na Satelitę rysuje mapę wektorową, którą magazyn trzyma. Zobacz [Style map i zasięg satelity](../map-styles-and-satellite/). Kafelki wysokości 3D są pobierane w tle wokół twoich dróg do tego samego magazynu. Zobacz [Teren 3D](../terrain-3d/).

Mapa cieplna jest osobno. Rysuje się na telefonie z twoich śladów, nie potrzebuje połączenia, ma własne miejsce i własny przełącznik. Zobacz [Mapa cieplna](../the-heatmap/).

## Gdy kafelka nie da się dostać

Host kafelków ma zdjęcia dla kraju, a kraj nie jest prostokątem, więc mapa przy granicy może poprosić o teren, którego host nie ma. Host odpowiada, że takiego kafelka nie ma. Veloq pamięta tę odpowiedź dla tego kafelka i dla każdego pod nim, więc powrót na ten sam teren nie pyta ponownie. Pamiętana jest tylko ta odpowiedź: timeout albo błąd serwera to po prostu gorsza chwila hosta i o kafelek pyta się znowu.
