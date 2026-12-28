---
title: "Wycieczka po Connect"
description: "Rama strony Connect, strony w niej, co potrafi to, czego nie potrafi telefon, i co jest tylko na telefonie."
sidebar:
  order: 3
translatedFrom: e7b334b6e7a66e6e94c3c5b063193a0b09a239fe
claims:
  - says: The sidebar groups the pages as Training, Analysis and Strength, with Library and Settings at the foot.
    proof: web/connect/pages.ts
  - says: Every page, filter and selection has its own address, so Back, bookmarks and copied links work.
    proof: web/connect/router.ts
  - says: Saved views are kept on the phone, so every linked browser sees them.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/saved_views.rs
  - says: The page keeps a copy that anyone who can use that browser can read, and draws pages it already holds without the phone, dated as of the last sync.
    proof: web/connect/copy.ts
  - says: Every edit offers undo in a toast.
    proof: web/connect/ui/Toast.tsx
  - says: Maps, Summary card, Notifications and Backup show on the computer and do not change there.
    proof: web/connect/settings.ts
  - says: Each chart can be viewed as a table, saved as a CSV or saved as an image.
    proof: web/connect/charts/ChartToolbar.tsx
---

Connect to Veloq na szerokim ekranie, czytający bibliotekę na twoim telefonie. Ta strona to jego mapa. Jeśli jeszcze tego nie zrobiłeś, najpierw [łączenie komputera](../linking-a-computer/).

{{walk connect-frame}}

## Rama

Po lewej jest pasek boczny, w grupach. **Trening** zawiera Aktywności, Kalendarz, Mapę, Trasy i Odcinki. **Analiza** zawiera Kondycję, Wolumen, Krzywe, Strefy, Okresy, Eksploruj i Wnioski. **Siła** zawiera Siłę, Ćwiczenia i Treningi. Biblioteka i Ustawienia siedzą u dołu, a Sesja na żywo pokazuje się na górnym pasku tylko wtedy, gdy telefon jedną nagrywa.

Wzdłuż góry są wyszukiwanie, chip połączenia i menu konta z językiem, motywem, rozmiarem tekstu, przełącznikiem kopii i jednym do wyłączania skrótów jednoklawiszowych. Naciśnij `Ctrl K` (`⌘ K` na Macu), żeby otworzyć paletę poleceń, i `?`, żeby zobaczyć klawisze. Każda strona ma też krótki klawisz, wymieniony w [skrótach klawiszowych](../advanced/keyboard-shortcuts/).

Każda strona, filtr i zaznaczenie są w adresie, więc Wstecz działa, zakładka wraca do tej samej przefiltrowanej tabeli, a skopiowany odnośnik otwiera ten sam widok w innej połączonej przeglądarce.

## Co dodaje szeroki ekran

- **Aktywności** to jedna tabela wszystkiego, z filtrami sportu, dystansu, czasu i innych, kolumnami, które wybierasz i zmieniasz, sumami i grupowaniem według etykiety. Zaznacz wiersze, żeby porównać, oznaczyć, ukryć z mapy cieplnej albo wyeksportować.
- **Porównaj** kładzie dwie lub więcej aktywności, odcinków albo ćwiczeń na jednym zestawie osi.
- **Kondycja, Wolumen, Krzywe, Strefy i Okresy** biorą zakres dat i rysują go większy, niż pomieści telefon. Okresy ustawiają dwa zakresy obok siebie.
- **Eksploruj** wykreśla dowolną liczbę względem dowolnej innej i dopasowuje linię. [Strony analiz](../advanced/the-analysis-pages/) mówią jak.
- **Odcinki** i **Trasy** mają listy i edycję. Strona odcinka trzyma jego historię pod kartą {{label connectPage.sections.history}}, a strona trasy kończy się własną, po stronie naraz. Odcinek, który zniknął, nadal pokazuje historię, a odnośnik zmiany w aktywności otwiera ją przy tym wpisie. [Laboratorium detekcji](../advanced/the-detection-lab/) próbuje ustawień odcinków na mapie, zanim je zachowasz.
- **Treningi** buduje zapisany trening siłowy klawiaturą.

Widoki, które zapisujesz, są trzymane na telefonie, więc widzi je każda połączona przeglądarka.

## Wykresy i tabele jako pliki

Każdy wykres ma menu, żeby zobaczyć go jako tabelę, zapisać CSV albo zapisać obraz. Tabela zapisuje kolumny, które widzisz.

## Zmienianie rzeczy

Edycje zrobione tutaj są robione na telefonie. Tam, gdzie zmianę można cofnąć, jej komunikat oferuje cofnięcie, a `Ctrl Z` cofa najnowszą. Zmiana potrzebuje telefonu: jeśli Veloq nie jest otwarty i na wierzchu, strona o tym mówi i czeka. Czytanie działa bez niego.

## Zadania w tle

Biblioteka wymienia każde zadanie, które telefon wykonuje, pod jego grupą. Każdy wiersz pokazuje stan zadania, na co czeka i ostatnie uruchomienie. Komputer połączony z prawem edycji dostaje też przyciski, które telefon oferuje dla tego zadania, takie jak Wstrzymaj i Uruchom teraz. Anulowanie kopii zapasowej albo przebiegu odcinków pyta najpierw, tak jak telefon. Komputer połączony tylko do odczytu widzi listę i żadnych przycisków.

## Co zostaje na telefonie

Niektóre ustawienia czyta się tutaj, a zmienia na telefonie: mapy, kartę podsumowania i powiadomienia, a strona kopii zapasowej tylko raportuje. Czujniki, nagrywanie, twoje konto, kopia zapasowa i przywracanie oraz czyszczenie pamięci podręcznej są tylko na telefonie. Nie ma sposobu, żeby usunąć pojedynczą aktywność, ani tutaj, ani na telefonie poza panelem debugowania. Ukrycie jej z mapy cieplnej, pominięcie w trasie i usunięcie całej biblioteki to opcje, które istnieją.

## Praca bez telefonu

Przy włączonej kopii strony już trzymane otwierają się bez telefonu i mówią **Stan na** z godziną. Strona, której nie trzymano, mówi, że potrzebuje twojego telefonu. [Łączenie komputera](../linking-a-computer/) mówi, jak wyłączyć kopię.
