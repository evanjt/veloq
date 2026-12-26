---
title: "Kondycja, zmęczenie i forma"
description: "Skąd biorą się kondycja, zmęczenie, forma i tempo narastania, co dodaje do nich jedna aktywność i jak czyta się formę."
sidebar:
  order: 2
translatedFrom: cf86dde65d743c6aac9dc800eebb7487518f8198
claims:
  - says: Fitness, fatigue and form are the days intervals.icu served, and Veloq adds nothing to them.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness.rs#wellness_days
  - says: A library without intervals.icu holds no fitness, fatigue or form, and an earlier version's are cleared.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/fitness_series.rs#clear_worked_out_figures
  - says: What one activity adds to fitness and fatigue is its load times one minus the exponential of minus one over the days, and a strength session adds nothing to fitness.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/zones.rs#activity_load_impact
  - says: The days default to 42 for fitness and 7 for fatigue.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/zones.rs#DEFAULT_FITNESS_DAYS
  - says: Form is rounded fitness minus rounded fatigue, or that as a share of rounded fitness, and has no figure when fitness rounds to nothing.
    proof: modules/veloqrs/rust/veloqrs/src/form.rs#form_in_unit
  - says: The same four edges place absolute form and percentage form in a zone.
    proof: modules/veloqrs/rust/veloqrs/src/form.rs#FORM_ZONE_BOUNDS
  - says: The Form setting follows the intervals.icu profile on Auto, and reads absolute when the library has no profile.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness.rs#reads_form_as_percent
---

Kondycja, zmęczenie i forma są z intervals.icu. Wylicza je z obciążenia każdego dnia, który ma, a Veloq pokazuje każdy dzień tak, jak intervals.icu go podał. Veloq niczego z tego nie liczy na telefonie, więc aktywność, której intervals.icu nie ma, nic nie dodaje, a biblioteka bez intervals.icu nie ma ani kondycji, ani zmęczenia, ani formy.

## Dwie średnie ruchome

Kondycja i zmęczenie to średnia dziennego obciążenia, która daje ostatnim dniom większy głos niż starym. Każdego dnia średnia przesuwa się w stronę obciążenia tego dnia o część różnicy:

```
average = average + (load − average) × weight
weight  = 1 − e^(−1 ÷ days)
```

Kondycja używa długiego ciągu dni, więc zmienia się wolno. Zmęczenie używa krótkiego, więc zmienia się szybko. Dni to te, które intervals.icu trzyma dla każdej daty, a pokazuje je {{label thresholds.title}}. Gdy ich nie ma, obowiązują wartości domyślne: {{fact fitness.defaultDays.fitness}} dni dla kondycji i {{fact fitness.defaultDays.fatigue}} dla zmęczenia. Dni nie ustawia się w Veloq.

Strona aktywności pokazuje, ile dodała ta jedna aktywność: jej obciążenie razy powyższa waga, dla kondycji i dla zmęczenia w jej dniu. Sesja siłowa dodaje do zmęczenia i nic do kondycji. Aktywność bez obciążenia z intervals.icu nie pokazuje udziału.

**Tempo narastania** to o ile kondycja zmieniła się w ostatnim tygodniu, tak jak intervals.icu podaje ją dla danego dnia.

{{walk fitness-chart}}

## Forma

Forma to kondycja minus zmęczenie, każde najpierw zaokrąglone, więc trzy liczby danego dnia zawsze się sumują. W procentach to ta różnica jako część zaokrąglonej kondycji. Dzień, którego kondycja zaokrągla się do zera, nie ma procentu.

| Forma                                                          | Strefa                         |
| -------------------------------------------------------------- | ------------------------------ |
| Poniżej {{fact form.edges.highRisk}}                           | {{label formZones.highRisk}}   |
| {{fact form.edges.highRisk}} do {{fact form.edges.optimal}}    | {{label formZones.optimal}}    |
| {{fact form.edges.optimal}} do {{fact form.edges.greyZone}}    | {{label formZones.greyZone}}   |
| {{fact form.edges.greyZone}} do {{fact form.edges.fresh}}      | {{label formZones.fresh}}      |
| {{fact form.edges.fresh}} i więcej                             | {{label formZones.transition}} |

Te same granice obowiązują, czy forma czyta się jako liczba, czy jako procent. Wybór **{{label settings.formDisplay}}** w ustawieniach {{label settings.display}} decyduje który: **{{label settings.formDisplayAuto}}** idzie za twoim profilem w intervals.icu, a gdy go nie ma, czyta się jako liczba.

## Czyje obciążenia

Obciążenia stojące za każdym dniem są z intervals.icu. Aktywność, której nie ma (plik, aktywność z Garmina, nagranie z telefonu), nie ma obciążenia, a wykres jest taki sam z nią i bez niej. [Czyja to liczba](../../whose-number-it-is/) wykłada, co biblioteka bez intervals.icu nadal pokazuje.

Gdy dwa źródła zgłaszają ten sam dzień, [Która liczba wygrywa](../../../sources/advanced/which-figure-wins/) mówi, które pokazuje dzień.
