---
title: "Garmin"
description: "Czytanie twoich aktywności i samopoczucia z Garmina kluczem z Garmin Connect, samodzielnie albo obok intervals.icu."
sidebar:
  order: 3
translatedFrom: b600ade856a10351ab897ad75d8cbe878492e706
claims:
  - says: The Garmin source brings every activity back to your first, and your wellness, and needs a key you make in Garmin Connect.
    proof: src/features/settings/components/AddSourceSheet.tsx#DETAIL_KEY
  - says: The key is kept on the phone and sent only to Garmin, never to Veloq's server.
    proof: src/features/settings/components/GarminConnector.tsx
  - says: A Garmin key needs no intervals.icu account.
    proof: src/shared/app/source/index.ts#SOURCES
  - says: Garmin is checked for new activities when the app opens, and by a pull in the background.
    proof: src/features/settings/components/SourcesList.tsx#UPDATES_KEY
  - says: A Garmin key added beside an intervals.icu sign-in never replaces it.
    proof: src/features/auth/components/GarminSetupHost.tsx
  - says: Activities intervals.icu does not have are kept in the library and shown in the lists, and do not change the fitness figures.
    proof: src/i18n/locales/en-GB.json#feedHintIntervals
  - says: When intervals.icu and Garmin hold activities on the same days but almost none match, the Sources list warns that each activity can show twice.
    proof: src/i18n/locales/en-GB.json#overlapTitle
  - says: Removing Garmin deletes the key from the phone, and the key keeps working at Garmin until you delete it there.
    proof: src/features/settings/lib/sourceRemoval.ts#withRemovalEffects
  - says: An activity deleted on Garmin stays in the library.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/library/sources.rs
---

Niektóre aktywności z Garmina nigdy nie docierają do intervals.icu, a niektóre przychodzą bez swoich danych. Klucz Garmina pozwala Veloq czytać je bezpośrednio z Garmina. Przynosi każdą aktywność wstecz do twojej pierwszej oraz twoje samopoczucie.

## Robienie klucza

Klucz robisz w Garmin Connect. Arkusz Garmina w Veloq odsyła na tę stronę, przyjmuje wklejony klucz i od razu mówi, czy Garmin go zaakceptował, czy został skopiowany w całości i czy potrafi czytać twoje aktywności. Klucz zostaje na telefonie i idzie tylko do Garmina. Używaj go zgodnie z warunkami Garmina.

## Samodzielnie albo obok intervals.icu

Nie potrzebuje konta intervals.icu. Jeśli logujesz się też do intervals.icu, klucz jest dodawany obok i nigdy go nie zastępuje, więc alerty i kalendarz intervals.icu zostają włączone. Aktywności, których nie ma w intervals.icu, zostają w bibliotece i są widoczne na listach, ale nie zmieniają wskaźników kondycji. Jeśli oba mają aktywności z tych samych dni, ale prawie żadna nie pasuje, lista Źródeł ostrzega, że każda aktywność może pokazać się dwa razy.

## Kiedy się aktualizuje

Garmin nie wysyła pushów. Veloq pobiera, gdy aplikacja się otwiera i przy odświeżeniu, a także w tle, więc aktywność z dzisiejszego ranka jest tam, gdy otworzysz aplikację, a nie w sekundę po jej zakończeniu. Pierwsze pobieranie cofa się po miesiącu i może trochę potrwać. Możesz je wstrzymać na jego stronie w Zadaniach w tle, a Wznów idzie dalej od miesiąca, do którego doszło. Wstrzymanie trwa, dopóki go nie zdejmiesz, a odświeżenie go nie zdejmuje. Anuluj przebieg kończy przejście w toku bez wstrzymania. Jeśli Garmin odrzuca klucz, strona oferuje Otwórz stronę Garmina, gdzie go wymieniasz. Szczegóły są w [jak działa synchronizacja](../advanced/how-sync-works/).

## Zdejmowanie

Usunięcie Garmina kasuje klucz z telefonu i zachowuje każdą aktywność, którą przyniósł. Żeby połączyć się ponownie, będziesz potrzebować nowego klucza, a stary nadal działa u Garmina, dopóki go tam nie usuniesz. Aktywność, którą usuniesz w Garminie, nie jest usuwana z Veloq. Zobacz [usuwanie źródła](../removing-a-source/).
