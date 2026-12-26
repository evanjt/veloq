---
title: "Poprawianie odcinka"
description: "Zmiana nazwy, przycinanie, łączenie, wyłączanie i co każde z tego robi z twoimi czasami."
sidebar:
  order: 4
translatedFrom: 38f29ebf0dd98d60d80d7466f86eb6b36bf12b6c
claims:
  - says: A trim must keep at least five points of the section's line.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/editing.rs#trimmed_line
  - says: A merge rebuilds the kept section's passes against its own line over the activities of both sections.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/merging.rs
  - says: A merge can leave out activities that never pass over the kept line, and the preview lists them before anything is written.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/merging.rs#merge_preview
  - says: A section can be switched off and back on.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/editing/enabled.rs
  - says: Finding sections again leaves trimmed, accepted and switched-off sections as they are.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/mod.rs#is_user_defined
---

Wykrywanie trafia z większością odcinków, a kilka myli. Każdą poniższą poprawkę możesz zrobić i każdą możesz cofnąć.

## Zmiana nazwy

Stuknij **{{label sections.renameTitle}}** i wpisz nazwę, którą rozpoznasz.

{{walk section-rename}}

## Przycinanie

Przeciągnij uchwyty początku i końca, żeby uciąć odcinek tam, gdzie chcesz. Przycięcie musi zachować co najmniej {{fact sections.minTrimPoints}} punktów linii, inaczej jest odrzucane. Przycięty odcinek to inny kawałek drogi, więc jego czasy są mierzone na nowej linii.

{{walk section-trim}}

## Łączenie

Dwa odcinki, które naprawdę są jedną drogą, można połączyć. Gdy odcinek ma podobny w pobliżu, jego strona pokazuje o tym komunikat. Stuknij komunikat, a otworzy się arkusz **{{label sections.mergeSections}}**. Wybierz drugi odcinek. Veloq odbuduje zachowany odcinek na aktywnościach obu.

{{gallery merge-confirm candidates}}

Zanim cokolwiek zapisze, podgląd wylicza aktywności, które łączenie by pominęło. To aktywności bez przejazdu przez zachowaną linię. Aktywność zostaje w twojej bibliotece. Po prostu nie jest liczona na tym odcinku.

## Wyłączanie

Odcinek, którego nie chcesz, można wyłączyć i później włączyć z powrotem. Otwórz menu odcinka i wybierz **{{label sections.removeSection}}**.

{{walk section-switch-off}}

## Gdy poprawka się nie trzyma

Ponowne znajdowanie odcinków to osobne działanie, **{{label settings.reanalyzeSections}}**. Zostawia w spokoju odcinki, które przyciąłeś albo wyłączyłeś.

{{walk detection-rescan}}
