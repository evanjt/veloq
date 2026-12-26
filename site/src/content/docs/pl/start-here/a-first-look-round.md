---
title: "Pierwsze spojrzenie"
description: "Pięć kart, co na której mieszka i gdzie są ustawienia."
sidebar:
  order: 4
translatedFrom: fa62281cde224fa213e0a92ddd859caffb8d1345
claims:
  - says: The app has five tabs, Feed, Map, Fitness, Insights and Settings.
    proof: src/shared/ui/BottomTabBar.tsx
  - says: The feed lists activities newest first and can be searched by name and filtered.
    proof: src/features/home/components/FeedScreen.tsx
  - says: The map shows every activity on one map.
    proof: src/features/maps/screens/MapScreen.tsx
  - says: The Fitness tab has four pages, Fitness, Calendar, Performance and Trends.
    proof: src/features/fitness/screens/FitnessScreen.tsx
  - says: With no intervals.icu and no wellness source, the Fitness tab opens on Calendar.
    proof: src/shared/app/fitnessEntry.ts
  - says: Insights cards are chosen by rules on the phone.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/insights/rank.rs#rank
  - says: Settings groups its rows under Appearance, Data and recording, and Library and backup, with the app tour under About.
    proof: src/features/settings/screens/SettingsTabScreen.tsx
---

Którędy byś nie wszedł, lądujesz na tych samych pięciu kartach u dołu. Oto co jest na każdej. Żadna nie potrzebuje przewodnika, ale oszczędza trochę stukania.

## {{label navigation.feed}}

{{walk tab-feed}}

Twoje aktywności, najnowsze pierwsze, każda jako karta z mapą, dystansem, czasem i paskiem pokazującym, ile czasu spędziłeś w każdej strefie. Pociągnij w dół, żeby zsynchronizować, wpisz coś w polu wyszukiwania, żeby znaleźć aktywność po nazwie, i otwórz filtry, żeby zawęzić po dacie, dystansie, czasie trwania, sporcie albo etykiecie. Stuknij kartę, żeby otworzyć aktywność. Przytrzymaj ją, żeby dostać menu.

## {{label navigation.map}}

{{walk tab-map}}

Wszystkie aktywności na jednej mapie. Kropki łączą się w grupy, gdy są blisko, a ślady rysują się przy przybliżaniu. Na mapie mieszka mapa cieplna i tam pokazują się odcinki, gdy Veloq jakieś znajdzie. Zobacz [mapy i wykresy](../../maps-and-charts/).

## {{label navigation.fitness}}

{{walk tab-fitness}}

Cztery strony, między którymi przesuwasz palcem: **Kondycja** (kondycja i zmęczenie w czasie), **Kalendarz**, **Wydajność** (twoje najlepsze wysiłki dla każdego czasu trwania) i **Trendy**. Zobacz [nauka o kondycji](../../fitness/). Biblioteka bez konta intervals.icu i bez źródła samopoczucia otwiera się na **Kalendarzu**, który nie potrzebuje żadnego z nich.

## {{label navigation.insights}}

{{walk tab-insights}}

Krótka lista rzeczy wartych uwagi, wybranych przez reguły działające na twoim telefonie: nowy rekord na odcinku, kamień milowy kondycji, ten tydzień na tle poprzedniego. Są też listy twoich tras i odcinków. Zobacz [trasy i odcinki](../../routes-and-sections/).

## {{label navigation.settings}}

{{walk tab-settings}}

Wiersze są pogrupowane według celu: **{{label settings.groupShows}}**, **{{label settings.groupCollects}}** i **{{label settings.groupKeeps}}**, gdzie są trasy i odcinki, kopia zapasowa, połączone komputery i import. Twoje konto to górny wiersz. Blisko dołu **{{label settings.appTour}}** odtwarza krótką wycieczkę po aplikacji, a **{{label settings.releaseNotes}}** pokazuje, co się zmieniło.

## Dokąd stąd

- Wybierz jeden odcinek, który często jeździsz albo biegasz, i otwórz jego stronę.
- Włącz [kopię zapasową](../../data/), zanim będzie ci potrzebna.
- Wróć do [sposobów wejścia](../ways-in/), gdy zechcesz dodać źródło.
