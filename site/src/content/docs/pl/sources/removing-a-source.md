---
title: "Usuwanie źródła"
description: "Co zatrzymuje usunięcie jednego źródła, co zachowuje i jedną rzecz, którą usuwa."
sidebar:
  order: 6
translatedFrom: a22c3b9e0613afdae6a3437cc92ecb9dcf9d83c3
claims:
  - says: Removing a source disables its row and stamps it rather than deleting it, so adding it back is the same row, and it touches no row of any other table.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/library/sources.rs
  - says: The removal asks once, says every activity and figure it brought stays and still counts in sections, records and the heatmap, and then lists what stops, what is hidden, what is refused and how its activities are held.
    proof: src/features/settings/lib/sourceRemoval.ts#removalLines
  - says: The things that can stop are planned workouts, search, uploads, alerts, how you felt, and weather and other activity figures.
    proof: src/features/settings/lib/sourceRemoval.ts#stoppedWords
  - says: Recordings waiting to upload are refused when intervals.icu is removed.
    proof: src/features/settings/lib/sourceRemoval.ts
  - says: Removing the Garmin source deletes the Garmin key from the phone, and removing the intervals.icu OAuth source also ends Veloq's access at intervals.icu.
    proof: src/features/settings/lib/sourceRemoval.ts#withRemovalEffects
  - says: A removed source stays in the list with its activities kept, and adding it back goes through the add sheet.
    proof: src/i18n/locales/en-GB.json#removedKeeps
---

Źródło możesz zdjąć w dowolnej chwili, po jednym. Biblioteka jest na twoim telefonie, więc usunięcie zmienia to, co biblioteka nadal dostaje, nie to, co już ma.

## Co zostaje

Każda aktywność i liczba, które przyniosło źródło, zostaje i nadal liczy się w twoich odcinkach, rekordach i mapie cieplnej. Usunięcie intervals.icu nie zabiera twoich aktywności z telefonu, a usunięcie Garmina nie zabiera z niego twoich aktywności z Garmina.

## Co mówi potwierdzenie

{{gallery source-detail intervals}}

Strona źródła ma wiersz, **{{label sources.remove}}**, który je usuwa. Pyta raz i wylicza dla tego źródła:

- co się zatrzymuje: zaplanowane treningi, wyszukiwanie, wysyłanie, alerty, jak się czułeś oraz pogoda i inne liczby aktywności, tam gdzie pochodzą tylko z tego źródła
- zaplanowane treningi, które są ukryte, dopóki znów nie dodasz intervals.icu
- nagrania czekające na wysłanie, które są odrzucane
- ile aktywności ma też inne źródło, a ile nie ma w żadnym innym i zostaje na telefonie
- szczegóły profilu i progi, które dostarczyło, jedyne rzeczy, które są usuwane

Usunięcie Garmina kasuje też klucz z telefonu. Klucz nadal działa u Garmina, dopóki go tam nie usuniesz. Usunięcie logowania OAuth do intervals.icu kończy też dostęp Veloq w intervals.icu, co wylogowuje inne telefony korzystające z konta. Jeśli nie można połączyć się z intervals.icu, żeby to zakończyć, Veloq o tym mówi i możesz usunąć dostęp w ustawieniach intervals.icu.

## Dodanie z powrotem

Usunięte źródło zostaje na liście oznaczone jako usunięte, z zachowanymi aktywnościami. Wybranie go otwiera arkusz dodawania, a ponowne dodanie używa tego samego wiersza. Garmin potrzebuje nowego klucza.

## Sklepy zdrowia

Usunięcie Health Connect albo Apple Health zachowuje jego treningi. Usunięcie treningu w aplikacji zdrowia natomiast usuwa go z Veloq, chyba że coś do niego dodałeś.

Zegarek na kablu nie jest źródłem, które się dodaje albo usuwa. Wyłącz **{{label experimental.usbWatch.title}}** na stronie funkcji eksperymentalnych, żeby go zatrzymać, a to, co przyniósł, zostaje, jak przy każdym pliku. Zobacz [Zegarek Garmin na kablu](../garmin-watch-cable/).

O tym, co daje każde źródło, zobacz [intervals.icu](../intervals-icu/), [Garmin](../garmin/), [pliki](../files-and-whole-exports/), [Apple Health](../apple-health/) i [Health Connect](../health-connect/).
