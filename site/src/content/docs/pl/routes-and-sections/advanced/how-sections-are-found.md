---
title: "Jak znajdowane są odcinki"
description: "Reguła detektora, czym jest odcinek, krok po kroku."
sidebar:
  order: 1
translatedFrom: 0e6a3e2c783c5ddaffd388bc22fc1d7248612969
claims:
  - says: A section is a maximal corridor stretch of near-constant traffic composition.
    proof: modules/veloqrs/rust/tracematch/src/sections/unified.rs
  - says: Tracks are rasterised into a coverage grid of cells about 100 metres across, recording which tracks pass through each cell and how many times.
    proof: modules/veloqrs/rust/tracematch/src/sections/unified.rs
  - says: A boundary between two stretches survives only where the diverging branch is itself a section.
    proof: modules/veloqrs/rust/tracematch/src/sections/unified.rs
  - says: A section's line is the medoid activity's own points, never an average.
    proof: modules/veloqrs/rust/tracematch/src/sections/mod.rs#FrequentSection
  - says: A fork must carry 15 percent of the traffic by default to split a stretch.
    proof: modules/veloqrs/rust/tracematch/src/sections/mod.rs#default_divergence_threshold
  - says: Detection is run over one pool of all sports by default, and the sport is derived from the traversals afterwards.
    proof: modules/veloqrs/rust/tracematch/src/sections/mod.rs#pool_sports
  - says: The visit floor depends on length, from two visits for 800 metres and over to six under 200 metres, with one more when the library holds over 200 activities.
    proof: modules/veloqrs/rust/tracematch/src/sections/unified.rs#required_visits_for_length
  - says: A line that moves more than 10 metres sideways is redrawn only after three activities in a row draw it there.
    proof: modules/veloqrs/rust/tracematch/src/sections/identity.rs#RECUT_SIDEWAYS_M
---

Odcinek definiuje jedna reguła: **maksymalny pas drogi o niemal stałym składzie ruchu.** Reszta tej strony to rozebranie tego zdania na części.

{{diagram stretch-becomes-section}}

## 1. Dowody

Każdy ślad jest kładziony na siatkę komórek o szerokości około {{fact sections.cellMetres}} metrów. Dla każdej komórki detektor zapisuje, które ślady przez nią przechodzą i czy każdy przechodzi raz, dwa razy czy trzy lub więcej razy. Liczenie uwzględnia wysokość, więc zakosy serpentyn go nie zawyżają.

## 2. Podział ruchu

Sąsiednie komórki łączą się, gdy przechodzą przez nie te same ślady, z tolerancją jednego śladu na drgania GPS, i gdy ślady te przechodzą tyle samo razy. Dwie komórki obok siebie na szerokiej drodze łączą się. Rozwidlenie dzieli pas. Dzieli go też zmiana tego, jak często droga jest używana: trzonek lizaka jest pokonywany dwa razy, a jego pętla raz, więc trzonek i pętla to różne pasy.

Czułość podziału to udział ruchu, który musi nieść odnoga, żeby liczyła się jako rozwidlenie. Domyślnie to {{fact sections.divergencePercent}} procent.

## 3. Przeżywają tylko widoczne granice

Cięcie między dwoma pasami zostaje tylko tam, gdzie odnoga sama jest odcinkiem. Cięcie, którego nikt nie widzi na mapie, kończyłoby odcinek bez powodu, który dałoby się wskazać. Wyjątkiem są nawroty, wejścia w pętle i miejsca, gdzie wiele aktywności się zaczyna lub kończy, bo każde z nich jest widocznym powodem, żeby skończyć. Strona odcinka nazywa powód, który zachowała dla każdego końca, jak opisuje [Czytanie odcinka](../../reading-a-section/).

Odcinki są rozłączne z założenia. Żadne nakładanie się nie jest usuwane później.

## 4. Poparcie

Pas staje się odcinkiem, gdy pokrywa go dość aktywności, a ich liczba zależy od długości:

| Długość | Potrzebne przejazdy |
|---|---|
| poniżej {{fact sections.visitTiers.edge1}} m | {{fact sections.visitTiers.visits1}} |
| od {{fact sections.visitTiers.edge1}} do {{fact sections.visitTiers.edge2}} m | {{fact sections.visitTiers.visits2}} |
| od {{fact sections.visitTiers.edge2}} do {{fact sections.visitTiers.edge3}} m | {{fact sections.visitTiers.visits3}} |
| {{fact sections.visitTiers.edge3}} m i więcej | {{fact sections.visitTiers.visits4}} |

Biblioteka z ponad {{fact sections.visitTiers.libraryOver}} aktywności wymaga w każdym wierszu o {{fact sections.visitTiers.libraryExtra}} przejazd więcej. Jest też minimalna długość, domyślnie {{fact sections.minLengthMetres}} metrów.

## 5. Geometria

Fragment pasa z każdej aktywności jest sprowadzany do jednego przejazdu. Detektor wybiera medoid, czyli aktywność najbliższą wszystkim pozostałym, i rysuje odcinek po jej własnych punktach. Pozostałe przejazdy są mierzone względem tej linii, żeby ocenić pewność i rozrzut odcinka. Odcinek to zawsze droga, którą ktoś naprawdę przejechał. Nigdy nie jest średnią i nigdy nie jest zszyty z kilku aktywności.

## 6. Kiedy linia się przesuwa

Nowa aktywność może sprawić, że detektor woli nieco inną linię odcinka. Linia, która przesuwa się w bok o najwyżej {{fact sections.sidewaysWaitMetres}} metrów, a której końce ruszają się o mniej niż {{fact sections.endWaitMetres}} metrów, jest rysowana od razu na nowo. Linia, która przesuwa się dalej w bok albo której koniec rusza się dalej, czeka, aż {{fact sections.changeConfirmations}} aktywności z rzędu narysuje ją w tym miejscu. Odcinek, którego użycie przenosi się na ścieżkę obok starej, podąża za nią, ale dwie ścieżki oddalone o kilka metrów nie mogą rysować się na zmianę. Aktywności zsynchronizowane razem liczą się po jednej, więc biblioteka zsynchronizowana za jednym razem kończy na tej samej linii co synchronizowana przejazd po przejeździe.

## Jedna pula

Domyślnie wszystkie sporty są wykrywane razem, więc droga, którą dzielą biegacz i kolarz, niesie przejazdy obu. Sport odcinka jest ustalany z przejazdów po cięciu.
