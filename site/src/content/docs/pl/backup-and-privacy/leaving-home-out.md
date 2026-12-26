---
title: "Pomijanie domu"
description: "Jak trzymać początek i koniec aktywności, czyli miejsce, w którym mieszkasz, poza udostępnianym śladem."
sidebar:
  order: 6
translatedFrom: 87ebba184ddbac39fc38a5dde9823dffbc2790e3
claims:
  - says: With a home set and a radius, GPX and FIT files leave out every part of each track inside a displaced circle that holds the radius around home, and only the exported copy is shortened.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/export.rs#PrivacyTrim
  - says: A library export of GPX or FIT files is trimmed the same way as a single share.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/tests/library_export.rs#a_fit_export_is_trimmed_by_the_privacy_radius_as_a_single_share_is
  - says: The decrypted and encrypted library exports are complete copies that keep the home location.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/tests/library_export.rs#a_decrypted_export_keeps_every_record_and_the_original_whole_under_a_privacy_radius
  - says: No backup carries the home coordinates; a backup carries a marker that a home was chosen, and the restore asks for it again.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/record_backup.rs#home_as_marker
  - says: A home that was chosen and is not held trims around where each track starts and stops.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/export.rs#PrivacyTrim
  - says: With no radius chosen yet, each activity file leaves out its start and end.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/export/privacy.rs#UNANSWERED_RADIUS_M
---

Aktywność, która zaczyna się pod twoimi drzwiami, pokazuje twoje drzwi. Jeśli udostępnisz ślad albo wrzucisz plik, tam właśnie mieszkasz.

## Ustawianie

W **{{label backup.sectionExport}}** otwórz **{{label settings.exportPrivacyRowTitle}}**.

{{walk backup-export}}

Veloq patrzy, gdzie zaczyna się większość twoich aktywności. Jeśli jedno miejsce się wyróżnia, proponuje je, a **{{label settings.exportPrivacyConfirm}}** przyjmuje je jako dom. Albo stuknij mapę, żeby postawić dom tam, gdzie jego miejsce. Potem wybierz promień. Veloq mówi, ile twoich aktywności to skróci, zanim na tym polegasz.

{{walk backup-export-home}}

Przy włączonym **{{label settings.exportPrivacyTitle}}** pliki GPX i FIT pomijają każdą część śladu wewnątrz koła wokół domu, gdziekolwiek w aktywności wypada. To koło nie ma środka pod twoimi drzwiami: jest przesunięte od nich o od jednej trzeciej do połowy promienia i poszerzone o tyle samo, więc wybrany promień zawsze jest w jego wnętrzu, a pliki udostępniane w czasie nie wskazują, gdzie jest dom. Przesunięcie jest ustalone przez sekret trzymany na urządzeniu i zmienia się, gdy przenosisz dom. Mapa pokazuje to koło, a liczba skróconych aktywności jest liczona względem niego, łącznie z aktywnościami, które mijają dom w połowie drogi. Skracana jest tylko wyeksportowana kopia. Nic w twojej bibliotece się nie zmienia, a twoje odcinki i czasy są mierzone na pełnych śladach.

## Pomijanie początku i końca bez domu

Za pierwszym razem, gdy udostępniasz aktywność, Veloq pyta, czy pominąć początek i koniec. Jeśli to wybierzesz, każdy plik pomija pierwsze i ostatnie 250 m śladu, a dom nie jest ustawiony. **{{label settings.exportPrivacyRowTitle}}** czyta wtedy, że początek i koniec są pomijane, a **{{label settings.exportPrivacyTitle}}** jest włączone. Wyłącz je, żeby udostępniać całe pliki, bez potrzeby domu. Ustawienie domu później przycina wokół niego zamiast tego. Jeśli jeszcze nie wybrałeś, każdy plik aktywności pomija początek i koniec, dopóki tego nie zrobisz, i arkusz o tym mówi. <!-- figure: the 250 m radius, UNANSWERED_RADIUS_M in persistence/export.rs -->

## Co obejmuje

- Pliki GPX i FIT, czy udostępniasz jedną aktywność, czy eksportujesz wiele.
- Te same pliki robione ze strony Connect, która na stronie Eksport mówi, czy przycięcie jest ustawione.

## Czego nie obejmuje

- Eksport zaszyfrowany i odszyfrowany to pełne kopie. Zachowują lokalizację twojego domu i pełne ślady, bo służą do przenoszenia albo zachowania biblioteki, nie do udostępniania.
- Kopia zapasowa. Nigdy w ogóle nie zawiera współrzędnych twojego domu. Ma tylko notatkę, że jakiś wybrałeś, a po przywróceniu Veloq prosi, żebyś ustawił go ponownie.

## Gdy aktywność jest za krótka, żeby ją udostępnić

Jeśli przycięcie zostawia za mało śladu, Veloq mówi, że nie zostało nic do eksportu, zamiast zapisywać plik.
