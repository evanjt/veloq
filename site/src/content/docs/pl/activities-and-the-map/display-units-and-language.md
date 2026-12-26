---
title: "Wyświetlanie, jednostki i język"
description: "Jasny i ciemny, metryczne i imperialne, jak pokazywana jest forma, twój główny sport i języki, którymi mówi Veloq."
sidebar:
  order: 9
translatedFrom: be3a3ce3c6ea82b91d30db16b1d636d511f0a44c
claims:
  - says: Appearance is System, Light or Dark.
    proof: src/features/settings/components/DisplaySettings.tsx
  - says: Units are Auto, Metric or Imperial, and Auto follows intervals.icu's setting when there is one and the phone's otherwise.
    proof: src/shared/app/UnitPreferenceStore.ts
  - says: Form can be shown as Auto, Absolute or Percent, and its row is drawn only when a connected source brings fitness.
    proof: src/features/settings/components/DisplaySettings.tsx
  - says: The primary sport is Cycling, Running or Swimming.
    proof: src/features/settings/components/DisplaySettings.tsx
  - says: Text follows the phone's size, grids and chart labels stop growing at 1.3 times, and from 2 times grids go to one column.
    proof: src/shared/ui/useLargeText.ts
  - says: Veloq is in seventeen locales, with System following the phone.
    proof: src/i18n/types.ts
---

**{{label settings.display}}** to pierwszy wiersz w sekcji Wygląd w Ustawieniach.

{{walk settings-display}}

## Motyw

**Systemowy**, **Jasny** albo **Ciemny**. Systemowy idzie za telefonem.

## Jednostki

**{{label settings.units}}**: Auto, Metryczne albo Imperialne. Auto idzie za ustawieniem jednostek w intervals.icu, jeśli je masz. W przeciwnym razie idzie za telefonem, a tam gdzie telefon milczy, za regionem: Stany Zjednoczone, Liberia i Mjanma są imperialne.

## Forma

**{{label settings.formDisplay}}** wybiera, jak zapisywana jest forma: Auto, jako liczba bezwzględna albo jako procent. Forma pochodzi z intervals.icu, więc ten wiersz pojawia się tylko wtedy, gdy połączone źródło dostarcza kondycję. Biblioteka bez takiego źródła go nie pokazuje.

## Główny sport

**{{label settings.primarySport}}**: kolarstwo, bieganie albo pływanie. Sport, który Veloq uważa za twój.

## Język

**{{label settings.language}}** wylicza duński, niemiecki (Niemcy i Szwajcaria), angielski (Australia, Wielka Brytania i USA), hiszpański (Hiszpania i Ameryka Łacińska), francuski, włoski, japoński, niderlandzki, polski, portugalski (Portugalia i Brazylia) i chiński uproszczony oraz **Systemowy**, który idzie za telefonem. W sumie to siedemnaście, licząc każdą wersję regionalną. Australijski angielski i szwajcarski niemiecki są pisane lokalnym głosem celowo.

## Czytanie po swojemu

Tekst idzie za rozmiarem, który ustawisz na telefonie. Siatki liczb, podpisy wykresów i pasek kart przestają rosnąć przy 1,3 raza, żeby pozostały czytelne i na swoich miejscach. Powyżej tego siatki tracą kolumnę, a od podwójnego rozmiaru schodzą do jednej. Przyciski mają co najmniej 44 punkty na iPhonie i 48 na Androidzie. Ograniczenie ruchu jest respektowane, mapy także. <!-- figure: the tap target sizes in theme/spacing.ts and the 1.3 and 2 times steps in DenseText and useLargeText -->

Wykresy odczytują swoje punkty czytnikowi ekranu, a **Pokaż dane** daje dowolny wykres jako tabelę. Kropki skupisk na mapie są zapowiadane razem z ich liczbą.

Na tablecie albo rozłożonym telefonie strony map kładą arkusz obok mapy, a na iOS te okna obracają się razem z urządzeniem. Telefony zostają pionowo, poza wykresem wziętym na pełny ekran.
