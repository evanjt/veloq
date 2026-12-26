---
title: "Czytanie odcinka"
description: "Co znaczą czasy na stronie odcinka i dlaczego niektóre są oznaczone jako szacunki."
sidebar:
  order: 3
translatedFrom: af4f7f3c366cedc5786e211acf7e4d74da480c32
claims:
  - says: Every pass is timed between two gates, one across the start of the section and one across the end.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/lap_timing.rs
  - says: A pass that stops short of a gate has the missing ground added at its own speed, and a long reach marks the time as estimated.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/lap_timing.rs#ESTIMATED_FROM_PROJECTED_M
  - says: The section page lists the quickest five efforts in each direction.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/progress.rs#BEST_EFFORTS
  - says: With six or more efforts the trend compares the median of the latest three with the median of the three before. With three to five it compares the latest with the first.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/progress.rs#improvement_signal
  - says: The trend on the page reads the efforts in the chosen range and names the month of the oldest one it compared.
    proof: src/features/routes/lib/sectionProgress.ts
  - says: The section's trend on Insights counts only efforts within a number of days of the latest.
    proof: modules/veloqrs/rust/veloqrs/src/stats/trend.rs#TREND_REACH_DAYS
  - says: A pass that is further from a gate than the matcher's slack has no time and is never ranked.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/lap_timing.rs
  - says: The page says why an end stops where it does from the reason the last detect kept nearest that end, and draws no line for an end with none.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/ledger_details.rs#end_reasons
---

Strona odcinka to lista każdego razu, gdy go przecinałeś, ułożona po kolei.

## Jak brany jest czas

Veloq rysuje linię w poprzek drogi na początku odcinka i drugą na końcu. Twój czas to to, ile zajęło ci przejechanie między nimi. Nie ma znaczenia, gdzie urządzenie akurat zapisało punkt, bo przekroczenie jest liczone między dwoma punktami po obu stronach linii. <!-- figure: a count of the fixes either side of a crossing, not a constant -->

Jeśli zacząłeś nagrywać kilka metrów za późno albo skończyłeś kilka metrów za wcześnie, Veloq dodaje brakujący kawałek z prędkością, z jaką jechałeś na tym końcu. Gdy musiał dodać {{fact sections.estimatedFromMetres}} metrów lub więcej, czas jest oznaczony **{{label sections.estimated}}** na liście okrążeń. Mniej mieści się w szumie przekroczenia, więc czas zostaje zwykły.

{{gallery section-lap-list estimated-lap}}

Aktywność, która nigdy nie podeszła dość blisko bramki, nie ma czasu. Nadal liczy się jako wizyta, ale nie trafia do rankingu.

## Gdzie się zaczyna i kończy

Gdy wiele twoich aktywności zaczyna się albo kończy na końcu odcinka, strona o tym mówi: ile aktywności na tym odcinku tam zaczyna się albo kończy i ile jedzie dalej, a odcinek poza tym miejscem jest o jedno stuknięcie. Odcinek kończy się w takim miejscu tylko dopóki dość ruchu biegnie dalej, więc dłuższa linia może się pojawić, gdy więcej go dalej biegnie. [Jak znajdowane są odcinki](../advanced/how-sections-are-found/) wyjaśnia tę zasadę. Koniec bez zapisanego powodu nie pokazuje linii, tak samo jak odcinek, który nazwałeś, przypiąłeś albo narysowałeś ręcznie, dopóki późniejsze wykrywanie jakiegoś nie zachowa.

## Najlepsze wysiłki

Strona wylicza najszybsze {{fact sections.bestEfforts}} wysiłków dla każdego kierunku. Przejazd odcinka w drugą stronę to osobna lista, bo góra i dół to nie to samo wzgórze.

{{walk section-best-efforts}}

## Trend

Trend mówi, jak najnowsze wysiłki wypadają na tle tych przed nimi. Przy sześciu lub więcej wysiłkach zestawia medianę trzech najnowszych z medianą trzech poprzednich. Przy trzech do pięciu zestawia najnowszy z pierwszym. Przy mniej niż trzech nic nie mówi, bo dwa punkty to nie trend. <!-- figure: the sentence counts efforts, not a constant -->

Strona czyta wysiłki w wybranym zakresie, a zdanie nazywa miesiąc najstarszego porównanego wysiłku, na przykład „z powrotem do grudnia 2025”. Karta odcinka w Analizach liczy wstecz tak samo, ale zatrzymuje się na {{fact routes.trendReachDays}} dniach przed najnowszym wysiłkiem, więc odcinek jeżdżony dużo lata temu i raz w tym miesiącu nie jest nazywany szybszym na podstawie tamtych lat.

## Drobne przerysowania

Czasem detektor przerysowuje linię odcinka, a grunt prawie się nie rusza. Historia nie wymienia każdego z nich. Składa serię w jedną przygaszoną linię, która podaje daty, które seria obejmuje, liczy przerysowania i mówi, że grunt jest ten sam. Opowiada tylko o przerysowaniach, które ruszyły grunt albo koniec.

## Pewność

Każdy odcinek niesie wynik pewności, liczony z tego, ile innych aktywności leży na jego linii i jak blisko. Więcej aktywności na linii, leżących bliżej niej, podnosi wynik.
