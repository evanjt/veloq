---
title: "Jak dopasowywane są trasy"
description: "Jak ocenia się, że dwie aktywności to ta sama trasa, razem z odległościami i procentami."
sidebar:
  order: 2
translatedFrom: e3cdf5c1323e4bfb9e164fc202282aca72cc59ba
claims:
  - says: Two routes are compared by the average of each route's mean distance to the other.
    proof: modules/veloqrs/rust/tracematch/src/matching.rs#compare_prepared_routes
  - says: A mean distance at or under the close distance scores 100 percent and at or over the far distance scores 0, with a straight line between.
    proof: modules/veloqrs/rust/tracematch/src/matching.rs#amd_to_percentage
  - says: Routes whose lengths differ by more than a factor of two are never compared.
    proof: modules/veloqrs/rust/tracematch/src/matching.rs#MIN_LENGTH_RATIO
  - says: A pair below the minimum match percentage is not grouped.
    proof: modules/veloqrs/rust/tracematch/src/matching.rs#compare_prepared_routes
  - says: Both routes must reach the minimum length, differ in length by no more than the allowed share, and have matching endpoints, or be loops.
    proof: modules/veloqrs/rust/tracematch/src/grouping.rs#geometry_allows_grouping
  - says: Direction is called reverse only when the reversed endpoint pairing is closer by at least 100 metres.
    proof: modules/veloqrs/rust/tracematch/src/matching.rs#determine_direction_by_endpoints
  - says: A match under 70 percent is a partial match and carries no direction.
    proof: modules/veloqrs/rust/tracematch/src/matching.rs#PARTIAL_MATCH_PERCENTAGE
---

Trasa to grupa całych aktywności. Para aktywności trafia do grupy, gdy przejdzie wszystkie poniższe testy.

{{diagram ride-becomes-route}}

## Testy, po kolei

1. **Długość.** Każda aktywność ma co najmniej {{fact matching.minRouteMetres}} metrów.
2. **Podobna długość.** Obie długości różnią się nie więcej niż o {{fact matching.lengthDifferencePercent}} procent dłuższej z nich.
3. **Punkty końcowe.** Start i koniec jednej leżą w odległości do {{fact matching.endpointMetres}} metrów od startu i końca drugiej, w dowolnej kolejności. Pętla, której start i koniec są od siebie w tej odległości, może zaczynać się w dowolnym miejscu pętli, o ile każdy start leży blisko ścieżki drugiej aktywności.
4. **Kształt.** Obie aktywności są próbkowane na nowo i każda jest mierzona względem drugiej.

## Wynik kształtu

Dla każdego punktu jednej aktywności bierzemy odległość do najbliższego punktu drugiej. Średnia tych odległości to średnia minimalna odległość. Liczymy ją w obie strony i uśredniamy oba wyniki.

Wynik to potem linia prosta między dwiema odległościami:

| Średnia odległość | Wynik |
|---|---|
| {{fact matching.closeMetres}} m lub mniej | 100% <!-- figure: the end of the score's own scale, not a tunable --> |
| {{fact matching.farMetres}} m lub więcej | 0% <!-- figure: the end of the score's own scale, not a tunable --> |
| pomiędzy | proporcjonalnie |

Aktywności z wynikiem co najmniej {{fact matching.minMatchPercent}} procent są kandydatami do tej samej grupy. Poniżej {{fact matching.partialPercent}} procent dopasowanie nazywa się częściowym i nie ma kierunku.

## Kierunek

Kierunek porównuje dwa sposoby parowania punktów końcowych: start ze startem i koniec z końcem oraz start z końcem i koniec ze startem. Parę uznaje za przeciwną tylko wtedy, gdy drugie parowanie jest bliższe o co najmniej {{fact matching.reverseMarginMetres}} metrów. W przeciwnym razie mówi „ten sam”. Dwie pętle zawsze mają ten sam kierunek.

## Grupy

Aktywności dołączają do grupy łańcuchowo: jeśli A pasuje do B, a B do C, wszystkie trzy tworzą jedną trasę, niezależnie od tego, czy A pasuje do C samo z siebie. Jedno luźne ogniwo może więc połączyć dwie grupy.
