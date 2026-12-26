---
title: "Szukanie aktywności"
description: "Szukanie po nazwie, zawężanie po dacie, dystansie, czasie, podjeździe, sporcie i etykiecie oraz co robić, gdy nic nie pasuje."
sidebar:
  order: 3
translatedFrom: 98706ba3a5851cab3d259b452791e20069641b3a
claims:
  - says: The search field looks through the whole library on the phone, matching the name or the sport, ignoring case, accents and surrounding spaces.
    proof: src/features/activity/lib/feedFilter.ts
  - says: The filter panel has Last 90 days, This year and Last year presets, and bars for date, distance, duration and climb.
    proof: src/features/activity/components/FeedFilterPanel.tsx
  - says: A bar with both handles on its ends is no filter.
    proof: src/features/activity/lib/feedFilter.ts
  - says: Filters of different kinds all have to hold, and chips of one kind are alternatives.
    proof: src/features/activity/lib/feedFilter.ts
  - says: When the phone's list runs out and a name or dates are set, the feed offers a search of intervals.icu.
    proof: src/features/activity/lib/remoteSearch.ts
---

Stuknij pole wyszukiwania u góry kanału: otwiera filtry i przyjmuje nazwę. Oba działają na całej bibliotece na twoim telefonie, nie tylko na tej części, którą już przewinąłeś.

{{walk tab-feed}}

## Wyszukiwanie

Pole dopasowuje nazwę aktywności albo jej sport. Wielkość liter, akcenty i zbłąkane spacje nie mają znaczenia, więc wielkie litery nadal znajdą nazwę pisaną małymi. Liczy się też sport: szukanie typu pływanie na otwartej wodzie znajdzie pływania. Aktywacja pola otwiera filtry. Zatwierdzenie nazwy zamyka je i zostawia nazwę jako chip, a zamknięcie wyszukiwania czyści nazwę i zamyka filtry.

## Filtry

Panel pozostaje przypięty nad listą, dopóki jest otwarty.

{{walk feed-filter-panel}}

- **Chipy sportów**, takie jak jazda, bieg, woda, marsz i siła.
- **Cztery przyciski**, Data, Dystans, Czas i Podjazd, po dwa w rzędzie na telefonie. Naciśnięcie jednego pokazuje pod nim jego pasek i chowa każdy inny, a ponowne naciśnięcie go chowa. Przycisk, którego filtr jest ustawiony, jest podświetlony. Każdy pasek ma dwa uchwyty; zostaw oba na jego końcach, a nic nie filtruje. Pasek daty ma gotowe ustawienia na ostatnie 90 dni, ten rok i zeszły rok.
- **Podjazd** daje wybór między Łącznie a Na km (Na milę przy jednostkach imperialnych) na jednym pasku. Łącznie to wszystkie wspięte metry. Na km dzieli podjazd przez dystans w kilometrach, więc aktywność krótsza niż kilometr albo bez dystansu czy podjazdu go nie ma i jest pomijana, dopóki jest ustawiony. Można ustawić oba, wtedy się łączą. Przycisku nie ma, gdy żadna aktywność w bibliotece nie ma podjazdu, a wyszukiwanie w twoim koncie intervals.icu nie jest oferowane, dopóki ustawiony jest zakres podjazdu.
- **Chipy etykiet**, najczęściej używane pierwsze. Skąd biorą się etykiety, opisuje [edycja aktywności](../editing-an-activity/).

Filtry różnych rodzajów się sumują: bieg, i ponad dziesięć kilometrów, i zeszły rok. Chipy jednego rodzaju są alternatywami: dwa wybrane sporty pokażą któryś z nich.

Przy zamkniętym panelu każdy działający filtr pokazuje się jako chip, który możesz usunąć, z liczbą tego, co pasowało.

## Nic nie znaleziono

Kanał mówi, których filtrów używał, i oferuje **{{label common.clearFilters}}**.

## Gdy telefon tego nie ma

Jeśli lista się skończyła, a wpisałeś nazwę albo ustawiłeś zakres dat, pojawia się **{{label feed.remote.offer}}**. Pyta intervals.icu, pokazuje, co znajdzie, pod osobnym nagłówkiem, a stuknięcie jednej pobiera ją i otwiera. To wymaga podłączonego konta intervals.icu. intervals.icu ogranicza, ile wyników zwraca wyszukiwanie po nazwie, a aplikacja mówi, kiedy to się dzieje.

Mapa ma własne filtry, opisane w [mapie](../the-map/).
