---
title: "Strony analiz"
description: "Co Volume, Curves, Zones, Periods i Explore liczą na komputerze oraz limity i zasady za każdą liczbą."
sidebar:
  order: 1
translatedFrom: 5bfd95b778851f01aa1c52a9bc0b9dd51dd30d2c
claims:
  - says: The Analysis group lists Fitness, Volume, Curves, Zones, Periods, Explore and Insights.
    proof: web/connect/pages.ts#NAV
  - says: Volume groups by week, month or year, measures time, distance, climb, load or the count of activities, and draws totals or a running total through the year.
    proof: web/connect/volume.ts#MEASURES
  - says: A power curve is read for cycling, a pace curve for running and swimming, and a heart rate curve for cycling and running.
    proof: web/connect/curves.ts#KIND_SPORTS
  - says: Grade-adjusted pace is offered for a running pace curve.
    proof: web/connect/curves.ts
  - says: Power zones are set for cycling only, and the other sports are read by heart rate.
    proof: web/connect/zones.ts#hasPowerZones
  - says: Zones groups time by week or month and shows it as time or as a share.
    proof: web/connect/zones.ts#zonesChoices
  - says: Explore draws any of thirteen figures against another, or a figure against the date.
    proof: web/connect/explore.ts#FIGURES
  - says: Explore fits an ordinary least squares line, and its spread is the square root of the squared residuals over the points less two, and zero for two points.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/activity_columns.rs#fit_line
  - says: No line is drawn for fewer than two points or for points that all share one horizontal value.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/activity_columns.rs#fit_line
  - says: Normalised power, efficiency factor and decoupling are intervals.icu's, and are blank for an activity it does not hold.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/ride_metrics.rs
  - says: A change on Periods is marked only when it passes a deadband set for each figure, and fatigue, form, climb and load carry no good or bad.
    proof: modules/veloqrs/rust/veloqrs/src/stats/trend_table.rs#TREND_METRICS
  - says: The percentage change is the move over the earlier total, rounded, and absent when the earlier total is not above zero.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/trends.rs#stat_trend
  - says: No change is judged while either period is not fully on the phone.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/trends.rs#summary_comparison
---

Strony analiz są w grupie **{{label connectPage.nav.analysis}}** na pasku bocznym. Czytają tę samą bibliotekę co telefon i dodają wybory, w których szeroki ekran jest dobry: dowolny okres, kilka sportów naraz i każdy wybór zapisany w adresie strony, więc zakładka albo skopiowany link otwiera ten sam wykres.

{{walk connect-fitness}}

## Volume

**{{label connectPage.volume.bucketLabel}}** to tydzień, miesiąc lub rok. **{{label connectPage.volume.measureLabel}}** to czas, dystans, przewyższenie, obciążenie albo liczba aktywności. **{{label connectPage.volume.viewLabel}}** to sumy każdego przedziału albo **{{label connectPage.volume.view.cumulative}}**, które biegnie przez cały rok. Aktywności bez zapisanego obciążenia są liczone osobno, więc suma obciążenia nigdy nie jest czytana tak, jakby miały zero.

## Curves

Krzywa to najlepsza liczba, jaką osiągnąłeś dla każdego czasu trwania, dla jednego sportu naraz: moc dla kolarstwa, tempo dla biegania i pływania oraz tętno dla kolarstwa i biegania. Krzywą tempa biegu można zobaczyć jako **{{label connectPage.curves.gap}}**.

Jeden wykres mieści do {{fact link.curveWindows}} okien, każde to okres, więc ten rok może leżeć nad {{label connectPage.curves.lastYearSameDates}} z zeszłego roku. Okno bez żadnego wysiłku mówi o tym, zamiast rysować płaską linię.

## Zones

**{{label connectPage.zones.kind}}** to moc albo tętno. Strefy mocy są ustawione tylko dla kolarstwa, a każdy inny sport jest czytany po tętnie. Czas w każdej strefie jest grupowany tygodniami lub miesiącami i pokazywany jako czas albo jako udział. Strefy to te z Ustawień, więc zmiana progu przesuwa to, co liczy ta strona. [Progi i strefy](../../../fitness/advanced/thresholds-and-zones/) mówią, skąd się biorą.

## Periods

Dwa okresy obok siebie, **{{label connectPage.periods.a}}** i **{{label connectPage.periods.b}}**, z sumą każdej liczby i zmianą między nimi. **{{label connectPage.periods.swap}}** zamienia je miejscami.

Panele czasu w strefach i krzywych czytają jeden sport, wybrany nad nimi i zapisany w adresie. Strona zaczyna od sportu z największym czasem w obu okresach. Kolarstwo jest czytane po mocy, a bieganie i pływanie po tętnie dla stref i po tempie dla krzywej.

Znacznik jest rysowany tylko wtedy, gdy zmiana przekracza strefę nieczułości przypisaną do danej liczby: kondycja i zmęczenie muszą ruszyć się o więcej niż punkt, a forma o dwa razy tyle, bo forma jest różnicą tych dwóch. Procent to zmiana względem wcześniejszej sumy, zaokrąglona do liczby całkowitej, i jest pomijany, gdy wcześniejsza suma wynosi zero.

Zmęczenie, forma, przewyższenie i obciążenie nie niosą oceny dobre lub złe, bo wyższa liczba nie jest ani jednym, ani drugim. Kondycja oraz godziny, aktywności i dystans tygodnia ją niosą.

Gdy któryś z okresów nie jest w całości na telefonie, strona mówi **{{label connectPage.periods.partial}}** Suma tego, co telefon ma, nie jest sumą okresu, więc zmiana względem niej byłaby zmianą, której nie zrobiłeś.

## Explore

**{{label connectPage.explore.xAxis}}** i **{{label connectPage.explore.yAxis}}** przyjmują każda jedną z trzynastu liczb, a oś pozioma może zamiast tego być **{{label connectPage.explore.figure.date}}**, co rysuje liczbę w czasie. Odczyt obejmuje {{fact link.exploreMostActivities}} najnowszych aktywności okresu, więc szeroki okres przy dużej bibliotece rysuje te świeże.

Linia to zwykłe dopasowanie metodą najmniejszych kwadratów, `y = a + bx`. Rozrzut obok niej mówi, jak daleko punkty leżą od linii: to pierwiastek z sumy kwadratów odstępów podzielonej przez liczbę punktów pomniejszoną o dwa. Linia przez jedną parę dopasowuje ją dokładnie, więc ich rozrzut wynosi zero. Linii nie rysuje się dla pojedynczego punktu ani wtedy, gdy wszystkie punkty mają tę samą wartość na osi poziomej.

Trzy z tych liczb pochodzą z intervals.icu i Veloq żadnej z nich nie liczy: **{{label connectPage.explore.figure.normalisedPower}}**, **{{label connectPage.explore.figure.efficiencyFactor}}** i **{{label connectPage.explore.figure.decoupling}}**. Aktywność, której intervals.icu nie ma, jest dla wszystkich trzech pusta, a nie zerowa.
