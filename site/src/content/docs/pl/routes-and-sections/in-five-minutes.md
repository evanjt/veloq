---
title: "Trasy i odcinki w pięć minut"
description: "Czym są trasy i odcinki, gdzie mieszkają w aplikacji i dwie rzeczy warte zrobienia najpierw."
sidebar:
  order: 2
translatedFrom: 47d53dadff5eb30927239508013bf2c08ddb8f59
claims:
  - says: A route needs at least the minimum length, and its length must be close to the others in its group.
    proof: modules/veloqrs/rust/tracematch/src/grouping.rs#min_route_distance
  - says: A section needs at least the minimum number of visits, a shorter stretch needs more of them, and a large library needs one more.
    proof: modules/veloqrs/rust/tracematch/src/sections/unified.rs#required_visits_for_length
  - says: Detection runs on the phone, and settings let you switch route matching off.
    proof: src/i18n/locales/en-GB.json#routeMatchingOff
  - says: The Climb control on Sections offers one measure at a time, total climb or average grade, and choosing the other clears the band set.
    proof: src/features/routes/components/NarrowingPanel.tsx
  - says: A section's total climb is the figure its row prints, the loss of a descent, the gain of a climb, and none under the least the row prints.
    proof: modules/veloqrs/rust/veloqrs/src/sections/mod.rs#shown_elevation
  - says: A route's climb is the climb of its representative activity, and a route whose activity is under a kilometre has no climb per kilometre.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/routes_screen.rs
  - says: A section or route with no figure for the measure chosen is left out while a band of that measure is set.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/routes_screen.rs
  - says: Sections and routes share one narrowing panel, opened from the filters button on each list.
    proof: src/features/routes/components/NarrowingPanel.tsx
  - says: With the panel shut, each set filter is a chip that removes only itself, and clear all appears once two are set.
    proof: src/features/routes/components/CatalogueListHeader.tsx
  - says: Within keeps the sections and routes within 5, 10, 25 or 50 km of you, and asks for your location first.
    proof: src/features/routes/lib/routesScreenQuery.ts#WITHIN_KM_STEPS
---

Otwórz **{{label settings.routesAndSections}}** w Ustawieniach, żeby zobaczyć, co Veloq znalazł. Wszystko na tej stronie pochodzi z aktywności, które już zsynchronizowałeś.

{{walk settings-routes-and-sections}}

## Trasy

Trasa to grupa aktywności, które poszły tą samą drogą. Para aktywności dołącza do tej samej trasy, gdy nakładają się na co najmniej {{fact matching.minMatchPercent}} procent, różnią się długością o najwyżej {{fact matching.lengthDifferencePercent}} procent i każda ma co najmniej {{fact matching.minRouteMetres}} metrów. Kierunek nie ma znaczenia. Niedzielna pętla przejechana w prawo i z powrotem w lewo to jedna trasa.

Przycisk **{{label narrow.climb}}** zawęża listę według podjazdu, jedną miarą naraz. **{{label narrow.climbTotal}}** zostawia trasy, których reprezentatywna aktywność wspięła się w paśmie, w metrach albo stopach przy jednostkach imperialnych. **{{label narrow.climbPerKm}}** zostawia te, których podjazd podzielony przez długość tej aktywności mieści się w nim, w metrach na kilometr albo stopach na milę przy jednostkach imperialnych. Aktywność krótsza niż kilometr nie ma liczby na kilometr, więc jej trasa jest pomijana, dopóki to pasmo jest ustawione. Trasa bez podjazdu jest pomijana, ilekroć ustawione jest pasmo podjazdu. Wybranie drugiej miary czyści ustawione pasmo.

Stuknij **{{label routes.filters}}**, żeby otworzyć panel zawężania. Przyciski **W promieniu**, od pięciu do pięćdziesięciu kilometrów, zostawiają trasy w wybranej odległości od miejsca, w którym jesteś. Potrzebują twojej lokalizacji, a dopóki jej nie zezwolisz, panel o nią prosi. **{{label narrow.usualTime}}** zostawia trasy, które zwykle jeździsz w paśmie czasu. **{{label narrow.months}}** zostawia trasy, które jeździsz w wybranych miesiącach, w dowolnej kombinacji z dwunastu. **{{label narrow.length}}** zostawia trasy w paśmie długości. Podjazd, długość, zwykły czas i miesiące otwierają się pojedynczo.

Przy zamkniętym panelu każdy ustawiony filtr pokazuje się jako chip nad listą. Stuknij krzyżyk chipu, żeby usunąć tylko ten filtr. **{{label narrow.clearAll}}** usuwa wszystkie, gdy ustawione są dwa lub więcej.

{{walk insights-routes}}

## Odcinki

Odcinek to kawałek drogi, który dzieli kilka twoich aktywności. Veloq potrzebuje kilku wizyt na fragmencie, zanim nazwie go odcinkiem. Im krótszy fragment, tym więcej wizyt potrzebuje, od {{fact sections.visitTiers.visits4}} dla długiego do {{fact sections.visitTiers.visits1}} dla krótkiego, a biblioteka z ponad {{fact sections.visitTiers.libraryOver}} aktywności potrzebuje {{fact sections.visitTiers.libraryExtra}} więcej. Tabela jest w [jak znajdowane są odcinki](../advanced/how-sections-are-found/).

Każdy odcinek zachowuje jeden prawdziwy ślad: linię, którą poszła jedna z twoich własnych aktywności. Nigdy nie jest średnią kilku aktywności.

Przycisk **{{label narrow.climb}}** zawęża listę według podjazdu, jedną miarą naraz. **{{label narrow.climbTotal}}** używa liczby, którą drukuje każdy wiersz: podjazdu odcinka, który się wspina, zjazdu tego, który schodzi, i większej z obu dla tego, który nie robi ani jednego, ani drugiego. Jest w metrach albo stopach przy jednostkach imperialnych. **{{label narrow.climbGrade}}** używa średniego nachylenia odcinka w procentach, ze znakiem, więc zjazd ma ujemne nachylenie. Odcinek bez liczby dla wybranej miary jest pomijany, dopóki jej pasmo jest ustawione, a wybranie drugiej miary czyści ustawione pasmo. Jednostki metryczne albo imperialne idą za ustawieniem w [wyświetlanie, jednostki i język](../../activities-and-the-map/display-units-and-language/).

Stuknij **{{label routes.filters}}**, żeby otworzyć ten sam panel zawężania, którego używa lista tras. Przyciski **W promieniu**, od pięciu do pięćdziesięciu kilometrów, zostawiają odcinki w wybranej odległości od miejsca, w którym jesteś, i potrzebują twojej lokalizacji. **{{label narrow.faster}}** i **{{label narrow.slower}}** zostawiają odcinki, których ostatnie 3 przejazdy poszły w tę stronę o więcej niż własny rozrzut odcinka, gdy ma on sześć przejazdów. Można ustawić tylko jedno z dwóch. Notatka pod nimi czyta: {{label narrow.trendNote}}. **{{label narrow.kindAll}}**, **{{label narrow.kindClimbs}}** i **{{label narrow.kindDescents}}** zostawiają każdy odcinek, tylko te, które się wspinają, albo tylko te, które schodzą. **{{label narrow.lastDone}}** zostawia odcinki, które zrobiłeś w ostatnich 7, 30, 90 lub 365 dniach. Podjazd, długość i ostatnio zrobione otwierają się pojedynczo.

Przy zamkniętym panelu każdy ustawiony filtr pokazuje się jako chip nad listą. Stuknij krzyżyk chipu, żeby usunąć tylko ten filtr. **{{label narrow.clearAll}}** usuwa wszystkie, gdy ustawione są dwa lub więcej.

{{walk insights-sections}}

## Dwie rzeczy warte zrobienia najpierw

1. Otwórz odcinek, który często jeździsz, i spójrz na jego najlepsze wysiłki. To najszybszy sposób, żeby zobaczyć, do czego służy ta strona.
2. Nadaj mu nazwę, którą rozpoznasz. Zmiana nazwy jest na stronie odcinka.

## Gdy wygląda źle

Odcinek, który jest za długi, za krótki albo połknął parking, można poprawić ręcznie. Zobacz [poprawianie odcinka](../fixing-a-section/). Jeśli cała mapa wygląda źle, miejscem do zaczęcia są ustawienia, a [dostrajanie](../advanced/tuning/) mówi, co robi każde z nich.

Jeśli wyłączysz dopasowywanie tras w Ustawieniach, Veloq przestaje grupować aktywności. To, co już znalazł, zostaje tam, gdzie jest.
