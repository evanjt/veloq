---
title: "Kiedy czas jest rekordem"
description: "Dlaczego aktywność ustanowiła albo nie ustanowiła rekordu osobistego na trasie lub odcinku."
sidebar:
  order: 3
translatedFrom: d9c66e8151b6110d092fb4420a7d8701951bdd8c
claims:
  - says: Passes are ranked within their direction, with 1 for the quickest.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/progress.rs#stamp_ranks
  - says: A pass counts when it is inside the route's distance band and its time is positive and finite.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/progress.rs#counts
  - says: Equal times rank the older pass first, since it set the mark first.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/progress.rs#stamp_ranks
  - says: A pass has a time only when it reaches both gates within the matcher's slack.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/lap_timing.rs
  - says: A route's record counts an attempt only when its distance is within the sport's band of the median distance of the route's attempts in that sport and direction.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/records.rs#counted_for_route_record
  - says: A route's record needs at least three counted outings in that sport and direction.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/records.rs#MIN_ROUTE_RECORD_ATTEMPTS
  - says: The band is 5% for cycling and running and 10% for every other sport.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/records.rs#route_distance_band
  - says: The stored counts and times are recounted when the pass rule changes between versions.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/pass_rule.rs#PASS_RULE_VERSION
---

Przejechałeś trasę albo odcinek szybciej niż wcześniej, a rekordu nie ma. Albo rekord dostała aktywność, po której spodziewałeś się wolniejszego czasu. Ta strona mówi, które czasy się liczą i dlaczego.

{{diagram effort-counts-for-record}}

Rekord to twój najszybszy policzony wysiłek w jednym kierunku, w jednym sporcie. Aktywność w przeciwnym kierunku albo w innym sporcie jest klasyfikowana osobno.

Przejazd poza pasmem dystansu nie jest klasyfikowany. Tabela okrążeń oznacza go jako „Outside the distance band” i zostaje na liście.

Przejazd, którego czas został rzutowany na odcinek niepokryty nagraniem, jest narysowany, ale klasyfikowany tylko wtedy, gdy żaden przejazd w jego kierunku nie miał czasu zmierzonego na ziemi. W przeciwnym razie leży poza kolejnością, więc nigdy nie zajmie miejsca nad przejazdem, który trzyma rekord.

{{walk section-laps-outside-band}}

## Na odcinku

Liczy się każdy przejazd z czasem. Przejazd ma czas, gdy dotrzesz do bramki na każdym końcu odcinka: jednej na linii startu i jednej na mecie. Przejazd, który nie dotrze do obu bramek, nie ma czasu, więc jest narysowany, ale nie klasyfikowany. [Czytanie odcinka](../../reading-a-section/) pokazuje, jak traktowany jest przejazd, który kończy się za wcześnie.

Odcinek nie ma limitu dystansu, bo dwie bramki wyznaczają mierzony fragment.

## Na trasie

Trasa jest mierzona na całej aktywności, więc aktywność, która ścięła zakręt, pobiłaby rekord, jadąc krócej. Żeby tego uniknąć, próba liczy się do rekordu trasy tylko wtedy, gdy jej dystans jest bliski zwykłemu dystansowi trasy.

Zwykły dystans to mediana dystansów prób na tej trasie w danym sporcie i kierunku. Pasmo wokół niej to {{fact routes.recordBandPercent}}% dla kolarstwa i biegania oraz {{fact routes.recordBandOtherPercent}}% dla każdego innego sportu. Brzeg jest w środku.

Na przykład pętla, której próby mają medianę 40 km, przejeżdżana rowerem, ma pasmo od 38 do 42 km. <!-- figure: a worked example at the current band; the band itself is the fact above -->

| Próba | Dystans | Liczy się |
|---|---|---|
| Skrócona | 38,5 km | Nie, poza pasmem, więc jest narysowana, ale nigdy nie dostanie rekordu <!-- figure: an attempt in the worked example --> |
| Jak zwykle | 40,2 km | Tak <!-- figure: an attempt in the worked example --> |
| Z małym objazdem | 41 km | Tak <!-- figure: an attempt in the worked example --> |
| Naokoło | 43 km | Nie <!-- figure: an attempt in the worked example --> |

Próba poza pasmem nadal jest na twojej liście, z własnym czasem. Nie może tylko być twoim rekordem.

Trasa potrzebuje też co najmniej trzech policzonych wyjazdów w tym sporcie i kierunku, zanim którykolwiek z nich będzie rekordem. Szybszy z dwóch jeszcze nim nie jest. Kopie tego samego wyjazdu liczą się raz. Strona trasy, kanał, powiadomienie i Insights stosują tę samą regułę. Odcinek nie ma takiego minimum.

## Remisy i dwa okrążenia

Dwa wysiłki z tym samym czasem klasyfikują starszy wyżej, bo to on pierwszy ustawił poprzeczkę. Dwa okrążenia jednego wyjazdu są klasyfikowane w kolejności, w jakiej je przejechano.

## Gdy reguła się zmienia

Gdy wydanie zmienia to, co liczy się jako przejazd, aplikacja przelicza każdy odcinek przy następnym otwarciu i do czasu, aż nowe liczby będą gotowe, pokazuje stare.
