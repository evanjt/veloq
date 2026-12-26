---
title: "Kanał"
description: "Lista aktywności na pierwszej karcie, karta nad nią i co niesie każda karta."
sidebar:
  order: 2
translatedFrom: 1cd69f223b018efff1cce8e9621aa9fd0f9151ff
claims:
  - says: The feed lists activities newest first, loads more as you scroll, and syncs when you pull down.
    proof: src/features/home/components/FeedScreen.tsx
  - says: A card shows a map picture, the sport, name and date, then distance, moving time and elevation, a bar of time in zones, then average pace for a run, walk, hike or swim, and load, average heart rate and average power.
    proof: src/features/activity/components/ActivityCard.tsx
  - says: Holding a card opens a menu with details, share, edit card stats, map style, 3D terrain and reset.
    proof: src/features/activity/components/ActivityCardContextMenu.tsx
  - says: The summary card shows one main figure with a sparkline and up to four smaller ones, chosen in Settings.
    proof: src/features/settings/stores/summaryCardPreferences.ts
  - says: A library with no fitness source leads with the week's time, the week's activity count and weight, with no line, and the card is hidden when the library is empty too.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/summary_card_choice.rs
  - says: An activity with no GPS gets a compact card with no map, and a strength session gets a muscle card.
    proof: src/features/activity/components/ActivityCard.tsx
---

Karta **{{label navigation.feed}}** to miejsce, w którym otwiera się Veloq. Najnowsze pierwsze, tak daleko wstecz, jak sięga synchronizacja.

{{walk tab-feed}}

## Lista

Przewijasz, a starsze aktywności się doładowują. Pociągniesz w dół i Veloq synchronizuje. Przycisk nagrywania usuwa się z drogi, gdy przewijasz w dół, i wraca, gdy przewiniesz w górę.

## Karta podsumowania

U góry jest karta z jedną główną liczbą i linią, po której możesz przeciągać palcem. Mały przycisk w jej prawym górnym rogu pokazuje okres: 1W, 1M, 3M, 6M albo 1Y. Stuknij, żeby przejść do następnego, a 1Y wraca do 1W. Otwiera się na 1M. Pod linią karty jest do czterech mniejszych liczb. Stuknij jedną, a otworzy się jej wykres. Które liczby się pokazują, wybierasz w **{{label settings.summaryCard}}** w Ustawieniach. <!-- figure: the period list in TIME_RANGES, shared/app/constants.ts -->

{{walk settings-summary-card}}

Jeśli żadne z twoich źródeł nie niesie zmienności rytmu serca, tętna spoczynkowego ani wagi, tych liczb nie ma, zamiast pokazywać puste.

Biblioteka bez źródła kondycji nie ma czego rysować, więc karta zaczyna od czasu tygodnia, w godzinach i minutach, z liczbą aktywności tygodnia i twoją wagą obok, bez linii. Tydzień bez aktywności czyta się jako 0 min. Bez kondycji i bez niczego w bibliotece karta jest ukryta. Wybierz własną główną liczbę w **{{label settings.summaryCard}}**, a ten wybór obowiązuje.

## Karta aktywności

Każda aktywność to jedna karta:

- obraz śladu albo nic, gdy nie ma GPS, i zamiast tego mniejsza karta;
- sport, nazwa i data oraz nazwa źródła, gdy aktywność nie pochodzi z intervals.icu;
- dystans, czas ruchu i przewyższenie. Liczba równa zero jest pomijana;
- pasek czasu spędzonego w każdej strefie, do siedmiu, według mocy, gdy sport ją ma, a w przeciwnym razie według tętna;
- średnie tempo na początku dla biegu, spaceru, wędrówki lub pływania, potem obciążenie, średnie tętno i średnia moc.

Na karcie mogą siedzieć dwa chipy. Jeden mówi, że ustanowiłeś rekord na trasie, albo jak daleko za swoim najlepszym byłeś. Drugi mówi, że odcinek na niej to rekord albo poprawa. Stuknij któryś, żeby otworzyć tę część aktywności.

Sesja siłowa dostaje kartę z pracującymi mięśniami zamiast mapy. Pobranie, które się nie udało, mówi o tym na karcie, z ponowieniem.

## Przytrzymaj kartę

Przytrzymanie karty otwiera menu: zobacz szczegóły, udostępnij, edytuj statystyki karty, wybierz styl mapy dla tej jednej aktywności, przełącz teren 3D i zresetuj wszystko do domyślnych. Udostępnij jest tylko wtedy, gdy intervals.icu nazwało aktywność, a udostępniany jest odnośnik do tej strony.

## Pierwsze uruchomienie

Gdy w bibliotece nic nie ma, kanał mówi, na co czeka: pierwsze pobranie, logowanie, wstrzymana synchronizacja albo że jeszcze nic nie ma. Każde z tych ma przycisk na następny krok.

## Czego kanał nie ma

Na kanale nie ma kalendarza. Dzisiejszy zaplanowany trening jest na pierwszej stronie Analiz, a kalendarz roku w Kondycji. Nie ma też wiersza sum, tylko licznik, gdy filtrujesz. Zobacz [szukanie aktywności](../finding-an-activity/).
