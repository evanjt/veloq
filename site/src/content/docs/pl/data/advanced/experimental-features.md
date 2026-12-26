---
title: "Funkcje eksperymentalne"
description: "Sześć niedokończonych funkcji za przełącznikiem, co każda dodaje i do czego zobowiązuje cię włączenie którejś."
sidebar:
  order: 5
translatedFrom: 01bbb700dc768af28b0806d43d7130813b44f52c
claims:
  - says: There are six experimental features, each off until turned on, and no switch turns them all on.
    proof: src/features/settings/lib/experimentalFeatures.ts#EXPERIMENTAL_FEATURES
  - says: A surface that belongs to a feature shows only while that feature is explicitly on.
    proof: src/features/settings/lib/experimental.ts#isExperimentalOn
  - says: The experimental page sits in the Developer group of Settings.
    proof: src/features/settings/components/DeveloperSection.tsx#DeveloperSection
  - says: Section correlations is a card on section pages, and its list chip needs a source that serves wellness.
    proof: src/features/routes/hooks/useWellnessLinksShown.ts#useWellnessLinksShown
  - says: Check Garmin in the background is a switch of its own, and the background check reads it.
    proof: modules/veloqrs/rust/veloqrs/src/push/garmin_check.rs#EXPERIMENTAL_FEATURE
  - says: The same switch lets Veloq send a Garmin watch the sections it is owed while Veloq is closed, and only to a watch that has taken sections before.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/watch_sections.rs#owed_watches
  - says: Climbing bests is a section of the best efforts screen.
    proof: src/features/fitness/screens/BestEffortsScreen.tsx#ClimbingSection
  - says: Update activities from Garmin gates the swap, the stub update, the automatic swap and the upload of originals that change intervals.icu's copy.
    proof: src/features/settings/lib/experimental.ts#garminAccountShown
  - says: Read a watch over USB reads activities from a Garmin watch on a cable, on Android only, and never writes to the watch.
    proof: src/features/settings/components/WatchImportPage.tsx
  - says: Grade adjusted draws both directions of a running section or route on one plot.
    proof: src/features/routes/components/section/PerformanceChartPanel.tsx
---

Sześć funkcji w Veloq to zapowiedzi. Są wyłączone, są ukryte, dopóki są wyłączone, i każdą włącza osobny przełącznik. Ta strona to jedyne miejsce, w którym je opisano. Pozostałe strony je pomijają i odsyłają tutaj.

Otwórz **{{label experimental.title}}** w grupie **{{label about.developer}}** na dole Ustawień. Wiersz pokazuje, ile z nich jest włączonych.

Strona zaczyna się od uwagi: {{label experimental.previewNote}} Przełącznik działa tylko dla swojej funkcji, nie ma przełącznika głównego.

## Co jest za przełącznikiem

### {{label experimental.sectionCorrelations.title}}

{{label experimental.sectionCorrelations.blurb}} Włączenie dodaje do stron odcinków kartę, która zestawia odczyty samopoczucia, takie jak sen czy tętno spoczynkowe, z twoją prędkością na odcinku, oraz chip na liście odcinków. Chip potrzebuje źródła, które dostarcza samopoczucie.

### {{label experimental.garminUpdate.title}}

{{label experimental.garminUpdate.blurb}} Cztery rzeczy zmieniają **twoje konto intervals.icu**, więc siedzą za tym przełącznikiem: podmiana kopii na plik Garmina, aktualizacja aktywności zastępczej, automatyczna podmiana i wysyłanie plików oryginalnych. Samo połączenie z Garminem, z logowaniem i pobieraniem, nie jest za nim. Tylko biblioteka demo trzyma swoje ekrany Garmina za przełącznikiem, bo w demo nie ma Garmina do połączenia. Przy włączonym przełączniku automatyczna podmiana pokazuje się jako **{{label backgroundJobs.jobTitle.garminSwap}}** w zadaniach w tle, z Wstrzymaj, Wznów i Uruchom teraz.

### {{label experimental.garminBackgroundCheck.title}}

{{label experimental.garminBackgroundCheck.blurb}} Jest wyłączone, dopóki go nie włączysz, a bez klucza Garmina sprawdzenie mówi o tym i o nic Garmina nie pyta.

Ten sam przełącznik utrzymuje odcinki twojego zegarka w świeżości, gdy Veloq jest zamknięty. Ustaw rekord we wtorkowym biegu, nigdy nie otwieraj Veloq, a gdy bieg zostanie zapisany, telefon wyśle ekranowi Veloq na twoim Garminie nowy rekord do pobicia. Dociera tylko do zegarka, który już pobrał odcinki z ekranu Veloq, nie wysyła powiadomienia, a gdy zegarek jest poza zasięgiem, próbuje później.

### {{label experimental.climbingBests.title}}

{{label experimental.climbingBests.blurb}} Dodaje sekcję wspinaczkową do ekranu najlepszych wysiłków, dla sportów, w których się wspinasz.

### {{label experimental.gradeAdjusted.title}} ({{label experimental.beta}})

{{label experimental.gradeAdjusted.blurb}} Wykresy odcinka lub trasy biegowej dostają widok, który kładzie oba kierunki na jednym wykresie jako tempo ekwiwalentne po płaskim.

### {{label experimental.usbWatch.title}}

{{label experimental.usbWatch.blurb}} Podłącz zegarek Garmin, a ekran zegarka wyświetli aktywności, których brakuje w twojej bibliotece, gotowe do odczytu. Ma własną stronę: [Zegarek Garmin na kablu](../../../sources/garmin-watch-cable/).

## Do czego zobowiązuje włączenie

Uwaga na stronie mówi, że włączając funkcję, akceptujesz, że jej dane mogą zostać wyczyszczone w przyszłej aktualizacji, bo to zapowiedzi. Każdy wiersz ma odnośnik, {{label experimental.open}}, do miejsca, gdzie funkcja się pokazuje. Dla korelacji odcinków i korekty o nachylenie to przykładowy odcinek z twojej biblioteki, a wiersz mówi o tym, gdy nic w bibliotece jeszcze funkcji nie pokazuje. Dla pozostałych to ekran Garmina, który otwierają obie funkcje Garmina, oraz ekran najlepszych wysiłków. Funkcja zegarka nie ma odnośnika, bo jej ekran pokazuje się tylko przy zegarku na kablu.

## Tryb debugowania

Tryb debugowania nie jest funkcją eksperymentalną. Dodaje panel deweloperski i diagnostykę na stronach aktywności, odcinków i tras, a odblokowuje się go, stukając wiersz z wersją na samym dole Ustawień. [Opis ustawień](../settings-reference/) mówi, jak.
