---
title: "Nowy teren"
description: "Co liczy wskaźnik nowego terenu w aktywności, dlaczego to kafelki, a nie dystans, i kiedy się zmienia."
sidebar:
  order: 6
translatedFrom: 1c8b38f485699629da8f6ab396140be3a2113abc
claims:
  - says: An activity's ground is the set of map tiles at one fixed zoom that its track touches, including the tiles a segment crosses.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/new_ground.rs
  - says: New ground is the share of those tiles that no earlier activity touched, with activities taken in the order they started.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/new_ground.rs#Covered
  - says: An activity with a stored track that cannot be read, or holds no valid point, has no fraction and adds nothing to the ground later activities are compared against.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/new_ground.rs#Novelty
  - says: The figures are rewritten whole, since an activity's value depends on every activity before it, and removing an activity clears and recomputes them.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/new_ground.rs
  - says: The activity's stats card shows the share, the tiles touched and the tiles not touched before, with the share rounded down to a whole number.
    proof: src/features/activity/components/stats/useActivityStats.ts
---

Aktywność może powiedzieć, ile jej terenu było nowe: jaka część miejsc, w których byłeś, nie była odwiedzona przez żadną wcześniejszą aktywność.

{{diagram new-ground-measured}}

## Kafelki, nie drogi

Teren nie jest mierzony w metrach nowej drogi. Mapa jest pocięta na stałą siatkę kafelków przy przybliżeniu {{fact maps.newGroundZoom}}, a teren aktywności to zbiór kafelków, których dotyka jej ślad, razem z tymi, które linia tylko przecina. Nowy teren to część tych kafelków, której nie dotknęła żadna wcześniejsza aktywność.

Aplikacja mówi o tym obok wskaźnika: „{{label activity.explanations.newGround}}”

Ponieważ siatka jest stała, o tym, czy dwie bliskie drogi dzielą kafelek, decyduje położenie granicy kafelka. Dwie równoległe ulice mogą wpaść w jeden kafelek, więc druga nie liczy się jako nowa. Jedna ulica może leżeć na granicy i dotknąć dwóch. Wskaźnik mierzy pokrycie względem siatki i dokładnie tym jest.

## Kolejność ma znaczenie

Aktywności są brane w kolejności, w jakiej się zaczęły. Pierwsza aktywność jest w całości nowa, a każda następna jest mierzona względem wszystkiego, co było przed nią. Wskaźnik aktywności zależy więc od całej twojej wcześniejszej biblioteki, a nie tylko od samej aktywności, i jest liczony od nowa w całości za każdym razem, gdy biblioteka się zmienia.

Usunięcie aktywności czyści je i zaczyna od początku, bo teren, który pokrywała tylko ta aktywność, jest nowy dla tych po niej.

## Co pokazuje karta

Statystyki aktywności pokazują **{{label activity.stats.newGround}}** jako procent zaokrąglony w dół, a pod nim **{{label activity.stats.newGroundTiles}}** i **{{label activity.stats.newGroundNewTiles}}**.

{{walk activity-new-ground}}

Aktywność bez zapisanego śladu nie ma wskaźnika. Taka, której ślad nie daje się odczytać albo nie ma żadnego poprawnego punktu, też go nie ma i nie dodaje nic do terenu, z którym porównywane są późniejsze aktywności.
