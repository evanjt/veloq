---
title: "Widżety i skróty"
description: "Widżety ekranu głównego, jak są świeże i sposoby otwarcia Veloq gotowego do nagrywania spoza aplikacji."
sidebar:
  order: 6
translatedFrom: dc940169f3ba9c1e62f4959bd3d53a6092cc527c
claims:
  - says: Every one-tap way into recording opens the record screen idle, so a tap in a pocket does not start a recording.
    proof: src/features/recording/lib/armCountdown.ts
  - says: On Android a Quick Settings tile opens an activity, and on iPhone a Control, Siri, Spotlight and Shortcuts can open one.
    proof: widget/android/java/RecordTileService.kt
  - says: A Control needs iOS 18, and Siri and Shortcuts offer a start phrase for the sports the athlete has recorded.
    proof: widget/ios/shared/VeloqAppShortcuts.swift
  - says: Choosing the metrics of the summary widget on an iPhone needs iOS 17, and an older iPhone gets a fixed set.
    proof: widget/ios/VeloqWidget/WidgetMetricIntent.swift
  - says: The widget age line turns amber after a day, on Android and on iPhone.
    proof: widget/android/java/SnapshotAge.kt
  - says: The Android widget refreshes in the background on a schedule, and every sync refreshes it.
    proof: modules/veloqrs/android/src/main/java/com/veloq/WidgetDataRefreshWorker.kt
  - says: Signed out or in the demo, a widget shows sample data marked as the demo.
    proof: src/features/home/lib/widgetSnapshot.ts
  - says: The Plan widget picks its days by the phone's date, so it moves on at midnight without the app, and each row opens Plan on that day.
    proof: widget/android/java/PlanWidgetModel.kt#dayUrl
  - says: A note, and an illness or injury mark a source sent, never reach the Plan widget.
    proof: modules/veloqrs/rust/veloqrs/src/widget_snapshot/plan.rs#shown
  - says: A plan change asks for a widget refresh.
    proof: src/features/home/hooks/usePlanWidgetRewrite.ts#scheduleWidgetSnapshot
---

Veloq ma pięć widżetów ekranu głównego i kilka sposobów otwarcia aplikacji gotowej do nagrywania. Wszystko jest na telefonie, nic nie jest wysyłane na serwer.

## Widżety

- **Podsumowanie**: główna liczba, jak się zmieniła w dniach wykresu, i wykres samej głównej liczby z wydrukowanymi jego dwoma granicami. Większe rozmiary dodają formę, twoje liczby pomocnicze i przycisk nagrywania. Zobacz niżej.
- **Ostatnia aktywność**: ostatnia aktywność, jak wypadła na swojej trasie, i ewentualne rekordy.
- **Analizy**: twoje najlepsze wnioski, a ty wybierasz, które rodzaje.
- **Siła**: schemat ciała z ostatnich trzydziestu dni.
- **Plan**: co jest zaplanowane na dziś, a na średnim widżecie także następne dwa dni. Zobacz niżej.

Na Androidzie każdy widżet zmienia rozmiar, a Podsumowanie i Analizy mają ekran ustawień, w którym wybierasz do czterech liczb pomocniczych. Ekran ustawień Podsumowania ma też wybór linii zmęczenia. Na iPhonie widżety siedzą tylko na ekranie głównym, nie na ekranie blokady. Wybór liczb albo rodzajów wniosków wymaga iOS 17, a starszy iPhone pokazuje stały zestaw.

### Co pokazuje Podsumowanie

Każdy rozmiar czyta się w tej samej kolejności: nazwa, jedna duża liczba, jej zmiana słowami, potem wykres.

- **Mały**: główna liczba i jej zmiana, na przykład „+6” nad „30 dni”, potem wykres głównej liczby. Gdzie pole jest dość szerokie, forma i jej strefa siedzą obok głównej liczby.
- **Średni**: główna liczba, jej zmiana i wykres po lewej. Po prawej są liczba zmęczenia, forma z jej strefą i twoje liczby pomocnicze. Niskie pola i duży tekst odrzucają ostatnie liczby jako pierwsze.
- **Duży**: to samo, z sześcioma tygodniami formy nad jej strefami. Od 300 dp wysokości zmęczenie dostaje też wykres pod główną liczbą.

Zmiana obejmuje dni, które pokazuje wykres, a podpis mówi, ile ich jest. Przy mniejszej historii mówi prawdziwą liczbę dni.

Wykres rysuje samą główną liczbę. Linia zmęczenia jest domyślnie wyłączona, więc nie dzieli już wykresu. Żeby ją włączyć, użyj **Pokaż linię zmęczenia** w ustawieniach karty podsumowania w aplikacji albo wyboru na własnym ekranie ustawień widżetu na Androidzie i na jego ekranie edycji na iPhonie. Zmęczenie dostaje wtedy własny wykres, ze swoją nazwą, liczbą i granicami. Na małym albo średnim widżecie zabiera miejsce ostatnim liczbom pomocniczym. Gdy pole jest za małe na oba, zmęczenie zostaje liczbą.

Bez źródła kondycji widżet zaczyna od czasu tygodnia, potem aktywności i wagi tygodnia, i nie rysuje wykresu. Wybór głównej liczby na ekranie ustawień widżetu wymienia tydzień obok kondycji, formy i HRV, a widżet ustawiony na jedną z nich ją zachowuje.

Skala wykresu nie zaczyna się od zera. Biegnie od najniższej do najwyższej wartości pokazanych dni, zaokrąglona na zewnątrz, i nigdy nie jest węższa niż 10 punktów. Obie granice są wydrukowane i nie ma wypełnienia pod linią. Spokojny miesiąc może więc wyglądać stromo, więc czytaj granice i zmianę słowami. <!-- figure: LOAD_PLOT_SPAN in home/lib/plotScale.ts -->

Widżety odświeżają się po każdej synchronizacji. Android odświeża je też co sześć godzin, gdy ma sieć i baterię do wykorzystania, a tam, gdzie włączyłeś sprawdzanie Garmina w tle, ono działa pierwsze w tym samym przebiegu. iPhone przeładowuje mniej więcej co cztery godziny, ale kiedy, decyduje iOS. Po dniu bez odświeżenia linia wieku robi się bursztynowa na obu. Po wylogowaniu albo w demo widżet pokazuje przykładowe liczby oznaczone jako demo.

### Co pokazuje Plan

Plan to twój tydzień na ekranie głównym, bez przewijania. Mały pokazuje pierwszy wpis na dziś, z liczbą wszystkiego innego zaplanowanego na ten dzień. Średni pokazuje dziś, jutro i pojutrze, po jednym wierszu. Dzień bez niczego mówi o tym, a wiersze trzymają swoje miejsca w obu wypadkach.

Widżet trzyma nadchodzący tydzień na telefonie i wybiera dziś według daty samego telefonu, więc przechodzi dalej o północy bez otwierania Veloq. Stuknij wiersz, a Plan otwiera się na tym dniu.

Wyścigi, treningi i twój własny wolny czas się pokazują. Notatki nie, tak samo jak oznaczenie choroby albo kontuzji przysłane przez połączone źródło, bo każdy może zerknąć na ekran główny. Gdy w nadchodzącym tygodniu nic nie jest zaplanowane albo Veloq nie zapisał jeszcze planu, widżet prosi o otwarcie Veloq. Wylogowanie albo usunięcie biblioteki go czyści.

## Start nagrywania spoza aplikacji

Każdy z nich otwiera Veloq na ekranie nagrywania z wybranym sportem. Nadal stukasz start. To celowe, żeby stuknięcie w kieszeni nic nie nagrywało.

| | Android | iPhone |
|---|---|---|
| Przytrzymanie ikony aplikacji | Trzy ostatnie sporty | Trzy ostatnie sporty |
| Kafelek Szybkich ustawień | Tak | Nie |
| Centrum sterowania, ekran blokady, przycisk akcji | Nie | iOS 18 i nowszy |
| Siri, Spotlight, Skróty | Nie | „Rozpocznij aktywność w Veloq” albo ostatni sport |
| Przycisk widżetu | Podsumowanie, średni i większe | Podsumowanie, średni i duży |

## Poza aplikacją podczas nagrywania

Nagranie na Androidzie ma powiadomienie z zegarem, dystansem, średnią prędkością i śladem trasy oraz przyciskami pauzy, okrążenia i zakończenia. iPhone ma Live Activity i Dynamic Island z zegarem, dystansem, prędkością i śladem oraz przyciskiem pauzy na iOS 17 i nowszym. iPad nie ma Live Activities. [Powiadomienia](../notifications/) wymieniają, co jeszcze wysyła Veloq.
