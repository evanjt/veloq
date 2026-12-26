---
title: "Edycja aktywności"
description: "Zmiana nazwy, sportu i wysiłku, dodawanie etykiet, eksport, ukrywanie z mapy cieplnej i to, co zostaje na telefonie."
sidebar:
  order: 6
translatedFrom: f172cea0b198402b0cb215bc0fb1505812fb0bcc
claims:
  - says: Edit details changes the name, sport, description and effort, and the changes stay on the phone and are never sent to the source.
    proof: src/features/activity/lib/activityEdit.ts
  - says: The edit sheet shows the day the activity was last edited, and lists each edit with what it was and who made it.
    proof: src/features/activity/screens/ActivityEditSheet.tsx
  - says: A name takes up to 200 characters and a description up to 10,000.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/activity/edits.rs
  - says: A label takes up to 40 characters, an activity carries up to 20, and case does not matter.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/activity/labels.rs
  - says: GPX needs a track, FIT needs a track, recorded samples or strength sets, and JSON and CSV need strength sets.
    proof: src/features/activity/lib/activityExportAvailability.ts
  - says: Hiding an activity from the heatmap leaves it in lists, totals and sections.
    proof: src/features/activity/components/ActivityOverflowMenu.tsx
  - says: There is no way to delete a single activity on the phone outside Debug mode.
    proof: src/features/activity/components/ActivityOverflowMenu.tsx
---

Wszystko tutaj zaczyna się od menu **Więcej opcji** aktywności. Są w nim edycja, etykiety, eksport, utwórz odcinek, ukryj z mapy cieplnej i odnośnik do aktywności w intervals.icu, jeśli to ono ją nazwało.

{{walk activity-more-options}}

## Edytuj szczegóły

Zmień nazwę, sport, opis i wysiłek, od 1 do 10. Nazwa może mieć do 200 znaków, a opis do 10 000.

Twoje zmiany zostają na tym telefonie. Przeżywają synchronizację i nigdy nie wracają do źródła. Pole, które zostawisz takie jak w źródle, nadal za nim idzie, więc zmiana nazwy w intervals.icu dalej dociera do aktywności, której nazwy nie ruszyłeś. **Przywróć oryginał** cofa twoją edycję.

{{walk activity-edit}}

Arkusz pokazuje dzień, w którym ostatnio zmieniłeś aktywność. Sport z sparowanego zestawu podnoszenia jest oznaczony jako **ustawiony przez parowanie**, więc widać, że nie był twoim wyborem. Pod formularzem **Zmiany** wymienia każdą edycję, co to było i kto ją zrobił: ty, połączony komputer albo parowanie.

## Etykiety

Wpisz etykietę albo wybierz taką, którą biblioteka już ma. Są twoje, mieszkają na tym telefonie i pojawiają się jako chipy w filtrach kanału. Etykieta ma do 40 znaków, aktywność może nosić do 20, a wielkość liter nie ma znaczenia. Tagi z intervals.icu nie są wczytywane jako etykiety.

{{walk activity-labels}}

Zmiana nazwy albo usunięcie etykiety w całej bibliotece jest możliwe tylko z Veloq Connect, strony, do której wchodzisz z komputera. Zobacz [Connect](../../connect/).

## Eksport

Aktywność można zapisać jako:

| Format | Wymaga |
|---|---|
| GPX | śladu |
| FIT | śladu, zapisanych próbek albo serii siłowych |
| JSON, CSV | serii siłowych |

Format, którego aktywność nie potrafi zrobić, jest wyszarzony, a obok powód.

{{walk activity-export}}

## Utwórz odcinek

**Utwórz odcinek** stawia aktywność na mapie: stuknij tam, gdzie odcinek się zaczyna, stuknij tam, gdzie się kończy, i zapisz. Zobacz [trasy i odcinki](../../routes-and-sections/).

## Ukryj z mapy cieplnej

Ukryj aktywność z mapy cieplnej, a zostanie na twoich listach, w sumach i w odcinkach. Tylko nie będzie na poświacie. Ustawienia, potem Mapy, wylicza to, co ukryłeś, a przy każdym jest przycisk, żeby pokazać je znowu.

{{walk settings-maps}}

## Usuwanie

W aplikacji nie ma usuwania pojedynczej aktywności, nie ma go też przez połączony komputer. Istnieje ukrycie jej z mapy cieplnej, pominięcie jej w trasie i usunięcie całej biblioteki. Zobacz [usuwanie](../../backup-and-privacy/deleting/).
