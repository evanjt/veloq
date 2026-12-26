---
title: "Ekran Ustawień, wiersz po wierszu"
description: "Gdzie w karcie Ustawień leży każde ustawienie, które wiersze pojawiają się tylko czasem i czym są wybory w Wyświetlaniu, Mapach i Pamięci."
sidebar:
  order: 3
translatedFrom: 25c1ca6b7e04871e728c1b0287f81305fd1a1a02
claims:
  - says: The Settings tab is an account row, then the groups Appearance, Data and recording, Library and backup, Support, About and Developer, then the version line.
    proof: src/features/settings/screens/SettingsTabScreen.tsx#SettingsScreenContent
  - says: The Training plan page holds the plan reminder and, with an intervals.icu account, the Keep my plan in step switch.
    proof: src/features/settings/components/PlanSettingsPage.tsx
  - says: The Activity history row shows only while an intervals.icu source is connected.
    proof: src/shared/app/historyRange.ts#useHistoryRangeOffered
  - says: Display holds appearance, units, form, primary sport and language.
    proof: src/features/settings/components/DisplaySettings.tsx
  - says: 3D terrain is Off, Smart or Always, and Smart draws 3D when the lowest and highest points of a route are far enough apart.
    proof: src/features/maps/lib/cameraAngle.ts
  - says: The map tile limit is chosen from a short list and has a default.
    proof: src/features/maps/lib/tileCacheBudget.ts#TILE_CACHE_BUDGET_CHOICES_MB
  - says: The Developer group holds Experimental features and one crash log row, which opens the log and shares it from there, and the Debug mode switch and the dashboard appear once the version line is tapped enough times.
    proof: src/features/settings/components/DeveloperSection.tsx#useVersionUnlockTap
  - says: A pending backup shows on the Backup and restore row as paused until the recovery key is saved.
    proof: src/features/settings/screens/SettingsTabScreen.tsx#lastBackupText
---

To jest karta Ustawień tak, jak jest zbudowana, grupa po grupie. Wiersz oznaczony „czasem” jest ukryty, dopóki nie ma tego, czego potrzebuje.

## Karta od góry do dołu

Na górze wiersz **{{label settings.account}}**, który otwiera twoje konto. Nad nim pokazuje się wiersz trybu offline, gdy telefon nie ma sieci, a gdy nagrywanie potrzebuje uprawnienia, pokazuje się karta o nim. Ikona połączonych urządzeń jest w prawym górnym rogu karty.

| Grupa | Wiersze |
|---|---|
| {{label settings.groupShows}} | {{label settings.display}}, {{label settings.maps}}, {{label settings.summaryCard}} oraz **{{label layout.editScreens}}**, jeden wiersz, który wylicza każdy ekran, jaki możesz urządzić |
| {{label settings.groupCollects}} | {{label settings.activityHistory}} (czasem), {{label thresholds.title}}, {{label planReminder.pageTitle}}, {{label recording.settings}}, {{label sensors.title}}, {{label notifications.settings.title}} |
| {{label settings.groupKeeps}} | {{label settings.routesAndSections}}, {{label backup.title}}, {{label remoteLink.title}}, {{label importCollection.title}}, {{label settings.storage}} |
| {{label settings.support}} | {{label support.review}}, {{label support.forum}} oraz, gdy są oferowane, {{label support.tipTitle}} i odnośnik do subskrypcji intervals.icu |
| {{label settings.groupAbout}} | {{label settings.appTour}}, {{label settings.releaseNotes}}, {{label about.title}} |
| {{label about.developer}} | {{label experimental.title}}, {{label support.viewCrashLog}}, a po odblokowaniu trybu debugowania przełącznik {{label settings.debugMode}} i, gdy jest włączony, panel deweloperski |

Pod grupami jest wiersz z wersją. {{fact debug.unlockTaps}} stuknięć w niego, każde w ciągu {{fact debug.unlockSeconds}} sekund od poprzedniego, odblokowuje przełącznik **{{label settings.debugMode}}**. Włączenie trybu debugowania dodaje panel deweloperski i diagnostykę na stronach aktywności, odcinków i tras.

Wiersz **Backup & restore** zamiast daty niesie uwagę, gdy kopie są wstrzymane z powodu klucza odzyskiwania, a datę ostatniej kopii pokazuje tylko przy włączonej automatycznej kopii.

## {{label settings.display}}

**{{label settings.appearance}}** to System, Jasny albo Ciemny. **{{label settings.units}}** to Auto, Metryczne albo Imperialne, gdzie Auto używa twojej preferencji z intervals.icu, gdy jest połączony, a w przeciwnym razie ustawień regionalnych telefonu. **{{label settings.formDisplay}}** to Auto, Bezwzględna albo Procent. **{{label settings.primarySport}}** to Kolarstwo, Bieganie albo Pływanie. **{{label settings.language}}** wylicza języki, na które aplikację przetłumaczono, czyli {{fact app.locales.length}} ustawień regionalnych, licząc warianty regionalne.

## {{label settings.maps}}

**{{label settings.terrain3D}}** to Wyłączone, Inteligentne albo Zawsze. Inteligentne rysuje karty w kanale i mapy aktywności w 3D, gdy najniższy i najwyższy punkt trasy dzieli co najmniej {{fact maps.smartReliefMetres}} m. **{{label settings.defaultStyle}}** wybiera mapę bazową, a **{{label settings.smartFallback}}** mówi, na co wraca inteligentny styl satelitarny tam, gdzie zdjęcia są słabe. **{{label settings.customiseByActivity}}** ustawia styl mapy dla każdego typu aktywności. Jest tu też mapa cieplna i lista aktywności z niej ukrytych, a wyłączenie mapy cieplnej usuwa jej kafelki.

## {{label settings.storage}}

**{{label settings.tileCacheLimit}}** to jedna z wartości {{fact maps.tileBudgetChoicesMb}} MB i zaczyna od {{fact maps.tileBudgetDefaultMb}}. Megabajt to tu milion bajtów. **{{label settings.clearMapCaches}}**, pokazywane, gdy jest jakaś pamięć map do wyczyszczenia, usuwa kafelki map, kafelki mapy cieplnej i podglądy 3D, a wracają one, gdy korzystasz z map. **{{label settings.clearAllReload}}** czyści zapisane w pamięci aktywności, ślady i dopasowanie tras i pobiera je od nowa, a w demo jest niedostępne. Aktywności i strumienie nigdy nie są usuwane z powodu wieku.

## {{label planReminder.pageTitle}}

Strona trzyma przypomnienie o planie, **{{label planReminder.switch}}**, wyłączone, dopóki go nie włączysz. Każdego ranka wymienia sesje i zawody na dany dzień, w pusty dzień milczy, a telefon trzyma ich 14 dni, więc ustają, jeśli nie otworzysz Veloq przez 14 dni. Z kontem intervals.icu ma też grupę **{{label planExchange.group}}** z przełącznikiem **{{label planExchange.switch}}**, wyłączonym, dopóki go nie włączysz, a pod nim jedną linię mówiącą, kiedy ostatnio wysłał i ile wpisów czeka. Linia zegarka mówi, do których zegarków intervals.icu wysyła treningi. Co przełącznik wysyła, o jakie dwa uprawnienia prosi i co robi jego wyłączenie, jest na stronie [wymiany planów](../../../sources/exchanging-plans/).

## {{label settings.activityHistory}}

Pokazywane tylko wtedy, gdy połączone jest źródło intervals.icu. Okno zaczyna się od {{fact sync.activityDays}} dni. Suwak sięga tylko dalej w przeszłość i pokazuje, mniej więcej ilu to aktywności, oraz dolną granicę tego, jak długo to potrwa, bo intervals.icu ogranicza, jak szybko można o nie prosić.
