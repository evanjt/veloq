---
title: "Która liczba wygrywa"
description: "Co się dzieje, gdy dwa źródła mają tę samą aktywność albo ten sam dzień snu, wagi czy tętna."
sidebar:
  order: 1
translatedFrom: 4a44b0d06651a3d5a0df3182cefefee19b6ef15c
claims:
  - says: An activity from a second source joins the row that already holds it, found by its source's own reference first.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/ride_sources.rs
  - says: Otherwise a file carrying both a recording device's serial number and creation time joins the row with the same pair.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/ride_identity.rs#existing_ride_for
  - says: Failing that, an activity joins the row with the same sport that started within the tolerance, a sport the file could not name matches any, and an exact sport is tried first.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/ride_identity.rs#existing_ride_for
  - says: For a lift, one side of which this phone recorded, two lifts are one workout when they run at once for at least half of the shorter, even when their starts are apart.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/ride_identity.rs#overlapping_lift_for
  - says: Garmin and intervals.icu each name an activity once, so a row that holds one of their activities does not take a second from the same source.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/ride_door.rs#exclusive
  - says: When more than one row fits, nothing is linked and the activity is stored as a row of its own.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/ride_identity.rs#Ambiguous
  - says: Each part of an activity is stamped with the source that last wrote it, and the parts are the points, the sample series, the laps, the figures, the zones, the intervals.icu figures and the exercise sets.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/ride_parts.rs#stamp
  - says: A source that joins a row adds its reference to it, and each part it gives is stamped with it, while a part it does not give keeps the source that gave it.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/ride_parts.rs#stamp
  - says: A phone lift paired by hand with a recording of the same day becomes one row, and the phone's session, sets and sources move onto it, with its file kept beside the other.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/lift_pairing.rs#pair_lift
  - says: A pairing made by hand is held by the row's sources, which are asked before anything else, so a later sync finds the pair rather than undoing it.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/ride_door.rs#held
  - says: A phone recording of a lift that the athlete parted from its pair is never paired again by Veloq, from either side.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/lift_pairing.rs#holds_parted
  - says: The phone's own upload of a lift is that lift's copy on intervals.icu, so it is not a second workout beside the watch's copy.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/lift_pairing.rs#own_lift_upload
  - says: A source that stops serving an activity is marked gone, not deleted.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/ride_sources.rs
  - says: A wellness day resolves group by group, and the first source in the order that holds any value of the group gives the whole group.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness_resolve.rs#PRECEDENCE
  - says: Fitness, fatigue, ramp rate and eFTP come from intervals.icu alone, and are blank without it.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness_resolve.rs#LOCAL_LAST
  - says: HRV, resting heart rate, sleep, steps, VO2 max, weight and body fat are tried in intervals.icu, Garmin, Health Connect, Apple Health, then imported files.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness_resolve.rs#DEVICES
  - says: An account export's daily summaries, sleep, HRV, weighings and VO2 max are stored as imported files' wellness, one day at a time.
    proof: modules/veloqrs/rust/veloq-import/src/wellness.rs#read
  - says: The watch's own monitoring, sleep, HRV and weight files in an account export fill the days and figures its JSON lacks, and the JSON leads on a day both hold.
    proof: modules/veloqrs/rust/veloq-import/src/wellness.rs#into_days
  - says: Soreness, fatigue, stress, mood and motivation come from intervals.icu alone.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness_resolve.rs#SelfReport
  - says: Your connector order puts the connectors you list first, and leaves the rest after them in the default order.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness_resolve.rs#from_connectors
  - says: Taking wellness from one connector only gives that connector's rows alone.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness_resolve.rs#from_connectors
  - says: The order is shown when two or more connectors are held, and changing it resolves every wellness day again.
    proof: src/features/settings/components/WellnessConnectorOrder.tsx#WellnessConnectorOrder
---

Biblioteka trzyma każdą aktywność raz, niezależnie od tego, jak przyszła, chyba że źródło nazywa aktywność po swojemu. Trzyma też liczby każdego dnia raz, choćby zgłaszało je wiele źródeł. Ta strona mówi, jak Veloq rozstrzyga, co jest czym, i co zostaje dwoma osobnymi rzeczami.

## Jedna aktywność, kilka źródeł

Aktywność może do ciebie dotrzeć z intervals.icu, z klucza Garmina, z pliku i z nagrania na tym telefonie. Zanim aktywność z któregoś z nich zostanie zapisana, Veloq sprawdza, czy biblioteka już ją ma.

{{diagram ride-from-several-sources}}

Poza odniesieniem, które źródło nadaje własnej aktywności, rozstrzygają dwie rzeczy:

- Plik zapisany przez urządzenie niesie numer seryjny urządzenia i czas utworzenia pliku. Jeśli zapisana aktywność ma tę samą parę, to jedna aktywność. Tak spotykają się własny plik komputerka rowerowego i jego kopia.
- W przeciwnym razie decydują start i sport. Dwa starty liczą się jako jeden, gdy dzieli je najwyżej {{fact rides.sameStartSeconds}} sekund. Plik, który nie potrafi nazwać swojego sportu, pasuje do każdego sportu, ale dopasowanie po dokładnym sporcie jest próbowane pierwsze. Dla ćwiczenia siłowego nagranego na tym telefonie następny w kolejce jest czas, w którym trwało, jak mówi kolejna sekcja.

Gdy pasuje więcej niż jedna zapisana aktywność, Veloq niczego nie łączy i zapisuje aktywność jako osobny wiersz.

Aktywność, która dołącza do wiersza, zapisuje, że to źródło ją ma. Jeśli źródło później przestanie ją udostępniać, zapis jest oznaczany jako zniknięty, a aktywność zostaje.

## Ćwiczenia siłowe, dopasowane po czasie trwania

Nagranie siłówki z zegarka i z telefonu często zaczyna się w odstępie minut, bo drugie włącza się po pierwszym. Dlatego gdy jedna strona to trening siłowy nagrany na tym telefonie, Veloq próbuje najpierw reguły startu, a gdy ta nie znajdzie wiersza, tej: dwa treningi siłowe to jeden trening, gdy trwają jednocześnie przez co najmniej połowę krótszego z nich.

Reguła obejmuje sesje siłowe i każdy trening bez śladu, który należy do rodziny siłowej. Nie obejmuje sesji wytrzymałościowych, bo dwie sesje mogą się nakładać, nie będąc jedną, więc zostają przy samej regule startu. Tak jak przy regule startu, gdy pasuje więcej niż jeden zapisany trening siłowy, nic nie jest łączone.

Parę, której Veloq nie znajdzie za ciebie, możesz złożyć ręcznie ze strony treningu. Kroki są na stronie [treningi siłowe](../../../recording/strength-workouts/).

## Co zostaje dwoma

Garmin i intervals.icu nazywają każdą aktywność raz. Gdy więc wiersz ma już aktywność z jednego z nich, druga aktywność z tego samego źródła to inna aktywność i zostaje osobnym wierszem. Plik, nagranie z telefonu i sesja zdrowotna nie nazywają aktywności raz, więc dwa pliki jednej aktywności dzielą wiersz.

Własne wysłanie treningu siłowego z telefonu do intervals.icu jest kopią tego treningu, a nie drugim treningiem obok kopii z zegarka. Nagranie z telefonu, które sportowiec rozdzielił z jego pary, nigdy nie jest już dopasowywane przez Veloq, z żadnej strony, dopóki sportowiec nie sparuje go ręcznie.

## Które źródło dało którą część

Aktywność to nie jedna rzecz. Wiersz zapamiętuje dla każdej części, które źródło ją dało: zapisane punkty, serie próbek (tętno, moc i reszta), okrążenia, ocenione liczby, czas w każdej strefie, liczby podane przez intervals.icu i serie ćwiczeń. Część niesie źródło, które zapisało ją ostatnie. Gdy to samo źródło zapisuje ją ponownie, nic się nie zmienia.

Źródło, które dołącza do wiersza, dodaje do niego własne odniesienie. Części, które daje, są oznaczane tym źródłem, a część, której nie daje, zachowuje źródło, które ją dało.

## Jeden dzień, kilka źródeł

Dzień samopoczucia może mieć liczby z intervals.icu, z Garmina, z Health Connect, z Apple Health i z zaimportowanych plików. Dzień pokazuje każdą **grupę** liczb z jednego źródła:

| Grupa | Sprawdzane w tej kolejności |
|---|---|
| Kondycja, zmęczenie, tempo przyrostu i eFTP | tylko {{label sources.kind.intervals}}, puste bez niego |
| HRV, tętno spoczynkowe, sen, kroki, VO2 max, waga, tkanka tłuszczowa | {{label sources.kind.intervals}}, {{label sources.kind.garmin}}, {{label sources.kind.healthConnect}}, {{label sources.kind.appleHealth}}, {{label sources.kind.files}} |
| Bolesność, zmęczenie, stres, nastrój, motywacja | tylko {{label sources.kind.intervals}} |

{{diagram wellness-day-resolves}}

Zaimportowane pliki są na końcu, bo nic ich nie odświeża. Eksport konta przynosi twoje stare dni, z podsumowań i z własnych plików zegarka ze snem, HRV, monitoringiem i wagą, a każde źródło na żywo nadal prowadzi w dniu, który mają oba.

Pierwsze źródło na liście, które ma jakąkolwiek wartość z grupy, daje całą grupę. Długość snu i wynik snu nigdy więc nie pochodzą z różnych źródeł, a HRV zachowuje metodę wiersza, z którego przyszło.

## Zmiana kolejności

Przy dwóch lub więcej połączonych źródłach strona konta je wylicza i pokazuje **{{label sources.wellnessOrder.title}}**. {{label sources.wellnessOrder.rule}}

{{gallery sources-list two-sources}}

{{gallery wellness-connector-order two-connectors}}

Ustawiona kolejność dotyczy każdej grupy, którą obsługuje dany konektor. Konektor pominięty na liście idzie za wymienionymi, w kolejności domyślnej. Ustawienie **{{label sources.wellnessOrder.useFrom}}** na jeden konektor idzie dalej dla liczb mierzonych: HRV, tętno spoczynkowe, sen, kroki, VO2 max, waga i tkanka tłuszczowa pochodzą wtedy tylko z wierszy tego konektora i nie pokazują wartości w dniu, którego on nie ma. Kondycja, zmęczenie, tempo przyrostu, eFTP i oceny samopoczucia się nie zmieniają. Liczby, które mają inne źródła, są ukryte, a nie usunięte.

Zmiana kolejności aktualizuje każdy dzień samopoczucia, a aplikacja mówi o tym, kiedy to robi.
