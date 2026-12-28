---
title: "Czytanie wykresów"
description: "Jeden pas na strumień, znacznik idący za palcem, tabela interwałów i strefy."
sidebar:
  order: 5
translatedFrom: cd8c0008116be974bcce6e2c148d9c68bbe87d90
claims:
  - says: The charts are one lane per stream stacked on one axis, each at its own scale with its own average line.
    proof: src/features/activity/components/ActivityChartsSection.tsx
  - says: A lane appears only when the activity has the stream, and speed or pace shows, never both.
    proof: src/features/activity/lib/chartConfig.ts
  - says: At least one lane stays on, and the choice is kept for every activity.
    proof: src/features/activity/components/ActivityChartsSection.tsx
  - says: Dragging sideways along a chart moves a marker on the map with no hold, and up and down still scrolls.
    proof: src/shared/charts/useChartGestures.ts
  - says: The intervals or laps table is open and tapping a row marks its range on the map.
    proof: src/features/activity/components/IntervalsTable.tsx
  - says: One row previews the time in each zone and opens a full zones page.
    proof: src/features/activity/components/ActivityChartsSection.tsx
  - says: Samples under the sport's auto-pause speed count as stopped and are left out of the pace line and its average.
    proof: src/features/activity/lib/chartConfig.ts
  - says: The weather lanes show the air temperature, feels-like, wind and gust intervals.icu holds for the activity, and Veloq asks no weather service.
    proof: src/features/activity/lib/chartConfig.ts
---

Wykresy to pierwsza karta aktywności. Każdy strumień, który aktywność ma, dostaje pas, a pasy układają się na jednej wspólnej osi, żebyś mógł przesuwać wzrok w dół strony: wzgórze w pasie wysokości, a pod nim rosnące tętno.

## Pasy

Chipy włączają i wyłączają pasy:

| Chip | Pokazuje |
|---|---|
| Moc | waty |
| HR | tętno |
| Kad | kadencję, w krokach na minutę przy ruchu pieszym |
| Prędk. | dla każdego sportu nieczytanego jako tempo |
| Tempo | dla biegów i marszów oraz dla pływania na 100 m lub 100 yd | <!-- figure: the swim pace unit in activity/lib/chartConfig.ts -->
| GAP | tempo skorygowane o nachylenie, z intervals.icu |
| Wys. | wysokość |
| Nach. | wygładzone nachylenie |
| W'bal | bilans W', z intervals.icu |
| Temp | temperatura z urządzenia |
| {{label chartTypes.airTemp}} | temperatura powietrza |
| {{label chartTypes.feels}} | temperatura odczuwalna |
| {{label chartTypes.wind}} | prędkość wiatru, ze stroną świata wiatru w punkcie, do którego przeciągasz |
| {{label chartTypes.gust}} | prędkość porywów wiatru |

Cztery pasy pogody to pogoda, którą intervals.icu ma dla aktywności, więc aktywność bez pogody nie ma takiego chipa. Veloq nie pyta żadnej usługi pogodowej. Tytuł każdego pasa kończy się jego źródłem, żeby temperatury z urządzenia i z pogody nie pomylić.

Chip jest tylko wtedy, gdy aktywność ma dany strumień, więc pływanie nie ma chipu Moc i nigdy nie dostajesz prędkości i tempa razem. Tempo skorygowane o nachylenie i bilans W' pochodzą z intervals.icu, więc aktywność z pliku, nagrania albo sklepu zdrowia nie ma żadnego z nich.

Za pierwszym razem widzisz moc dla sportu, który ją mierzy, tempo dla pływania i tętno dla reszty. Przynajmniej jeden pas zostaje włączony, a to, co wybierzesz, jest zapamiętane dla każdej aktywności. Wysokość pasa maleje, gdy dodajesz pasy, żeby wszystkie się zmieściły.

Każdy pas rysuje własną linię średniej. Prędkość i tempo uśredniają dystans po czasie ruchu, a odcinek wolniejszy niż prędkość automatycznej pauzy dla danego sportu liczy się jako postój: jest pomijany w linii tempa i w średniej.

Oś pozioma może być dystansem albo czasem.

## Podążanie za punktem

Połóż palec na wykresie i przeciągnij w bok. Na mapie podąża za nim znacznik. Nie musisz najpierw przytrzymywać. Przeciąganie w górę albo w dół nadal przewija stronę. Stuknięcie przypina punkt.

Gdy długa aktywność ma więcej próbek, niż wykres ma pikseli, każdy piksel zachowuje swoją pierwszą, najniższą, najwyższą i ostatnią, więc pik sprintu nie jest wygładzany.

Wykres może iść na pełny ekran, co obraca telefon do poziomu. **Pokaż dane** daje ten sam wykres jako tabelę, którą czyta także czytnik ekranu.

{{walk activity-charts}}

## Interwały i okrążenia

Pod pasami jest tabela, z nagłówkiem Interwały albo Okrążenia, zależnie od tego, czym są pozycje, z dystansem, czasem, prędkością lub tempem, tętnem i mocą dla każdej. Chipy nad nią dają liczbę i łączny czas w każdej strefie. Stuknij wiersz, a jego zakres zostanie zaznaczony na mapie. Stuknij go jeszcze raz, żeby wyczyścić. Tabela jest otwarta, nie schowana.

## Strefy

Jeden wiersz podgląda czas spędzony w każdej strefie. Stuknij go, żeby zobaczyć całą stronę.

{{walk activity-zones}} Skąd biorą się granice i dlaczego tętno na granicy liczy się tam, gdzie się liczy, jest w [czas w strefach](../../maps-and-charts/advanced/time-in-zones/).
