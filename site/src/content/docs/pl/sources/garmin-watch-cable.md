---
title: "Zegarek Garmin na kablu"
description: "Odczyt aktywności prosto z zegarka Garmin podłączonego do telefonu z Androidem, co znaczy każdy komunikat i czego ta funkcja nie potrafi."
sidebar:
  order: 4
translatedFrom: fb3b09860c309c4b0d2b4db0814d61ab3181f45d
claims:
  - says: Watch import is an experimental feature, off until turned on, and Android only.
    proof: src/features/settings/lib/experimentalFeatures.ts#EXPERIMENTAL_FEATURES
  - says: Veloq reads the watch and never writes to it.
    proof: src/features/settings/components/WatchImportPage.tsx
  - says: The watch screen says one line for each state of the watch, and offers the action that state allows.
    proof: src/features/settings/lib/watchImportLines.ts#watchImportAction
  - says: A watch that stays getting ready past the limit gets a line that says how to reseat it.
    proof: src/features/settings/lib/watchImportLines.ts#PREPARING_SLOW_MS
  - says: A read keeps going with Veloq closed or the screen left, and Cancel stops it after the file in hand.
    proof: modules/veloq-usb-watch/android/src/main/java/com/veloq/usbwatch/WatchReadService.kt
  - says: With the feature off, a listed watch posts one offer in the notification panel, and the phone's device list is the only thing read.
    proof: src/features/settings/lib/notifications/watchCableNotice.ts
  - says: The watch mark in the title bar shows while the feature is on, outside demo, on Android, with a watch on the cable.
    proof: src/shared/ui/WatchCableHeaderItem.tsx
  - says: The watch screen lists the files the library lacks, and counts those it probably holds already.
    proof: src/features/settings/lib/watchImport.ts#splitWatchAnswers
---

Zegarek Garmin może przekazać telefonowi swoje pliki aktywności przez kabel do ładowania. Veloq je czyta, zachowuje te, których brakuje w twojej bibliotece, i robi to bez wcześniejszej synchronizacji zegarka z czymkolwiek. To przydatne przy treningu, który nigdy nie dotarł do Garmin Connect, i w podróży bez zasięgu.

## Czego potrzebujesz

- telefonu z Androidem i kabla dołączonego do zegarka, z przejściówką, jeśli telefon ma inne gniazdo
- zegarka Garmin ustawionego na tryb USB **telefon** albo **MTP**, nie pamięć masowa
- włączonej funkcji: otwórz **{{label experimental.title}}** w grupie **{{label about.developer}}** w Ustawieniach i włącz **{{label experimental.usbWatch.title}}**

Bez żadnego konta pierwszy ekran ma wiersz, **{{label login.startWatch}}**, który przynosi aktywności z zegarka kablem. {{label login.watchBrings}}

To zapowiedź, więc jest wyłączona, dopóki jej nie włączysz. Przy wyłączonej funkcji i podłączonym zegarku Garmin panel powiadomień proponuje ją raz, a stuknięcie włącza ją i otwiera ekran zegarka. Ta propozycja czyta tylko własną listę podłączonych urządzeń telefonu i nic więcej.

## Odczyt zegarka

Podłącz zegarek. Znaczek zegarka pojawia się na pasku tytułu, dopóki jest na kablu, i otwiera ekran zegarka o tytule **{{label watchImport.title}}**.

{{walk watch-import}}

Za pierwszym razem zapisz aktywność na zegarku i najpierw daj mu się zsynchronizować, potem stuknij **{{label watchImport.action.connect}}**. Android pyta, czy pozwolić Veloq używać urządzenia. Veloq czyta wtedy listę plików zegarka, odkłada te, które biblioteka już ma, i pokazuje resztę w **{{label watchImport.listTitle}}**. Wybierz kilka albo weź wszystkie, a Veloq skopiuje je i zaimportuje jak każdy inny plik.

Zegarek może potrzebować do {{fact watch.gettingReadySeconds}} sekund, żeby być gotowym, więc daj mu minutę, zanim zaczniesz coś kombinować.

Odczyt trwa dalej, jeśli opuścisz ekran albo zamkniesz Veloq. Pliki już skopiowane zostają, więc kabel wyciągnięty w połowie kosztuje cię plik w toku i nic więcej. **{{label watchImport.action.cancel}}** zatrzymuje odczyt po bieżącym pliku.

## Co znaczy każdy komunikat

| Ekran mówi | Co to znaczy | Co zrobić |
|---|---|---|
| {{label watchImport.line.absent}} | Nic na kablu, co telefon rozpoznaje. | Sprawdź, czy kabel przesyła dane, a nie tylko ładuje. |
| {{label watchImport.line.preparing}} | Zegarek otwiera się na telefon. | Poczekaj. |
| {{label watchImport.line.preparingSlow}} | Nie odpowiedział na czas. | Zrób, co mówi: wepnij kabel ponownie i sprawdź tryb USB zegarka. |
| {{label watchImport.line.needsTap}} | Android jeszcze nie wpuścił Veloq. | Stuknij {{label watchImport.action.connect}} i zaakceptuj. |
| {{label watchImport.line.busy}} | Zegarek używa własnej pamięci, na przykład zapisuje aktywność. | Poczekaj, potem spróbuj ponownie. |
| {{label watchImport.line.ready}} | Wszystko gotowe. | Stuknij {{label watchImport.action.read}}. |
| {{label watchImport.line.finished}} | Pliki, o które prosisz, są skopiowane. | Odłącz albo odczytaj jeszcze raz. |
| {{label watchImport.line.stalled}} | Zegarek ucichł w połowie odczytu. | Wepnij kabel ponownie i spróbuj raz jeszcze. |
| {{label watchImport.line.unsupported}} | Veloq nie dogadał się z tym zegarkiem. | Ustaw jego tryb USB na telefon albo MTP. |
| {{label watchImport.line.off}} | Dwa błędy z rzędu, więc funkcja sama się wyłączyła. | Stuknij {{label watchImport.action.turnOn}}, gdy zechcesz spróbować ponownie. |

## Bezpieczeństwo

Veloq tylko czyta z twojego zegarka. Niczego na nim nie zapisuje i niczego z niego nie usuwa.

Każde połączenie USB z zegarkiem może mimo to go zrestartować albo przerwać trwający zapis, cokolwiek jest po drugiej stronie. Zapisz aktywność i zsynchronizuj zegarek, zanim go podłączysz.

## Czego nie potrafi

- Nie działa na iPhonie.
- Nie sięga do zegarka, który telefon widzi jako dysk. Ustaw zamiast tego zegarek na tryb telefonu albo MTP.
- Czyta aktywności. Sen i zmienność rytmu serca mogły już opuścić zegarek, więc pochodzą z twojego klucza Garmin albo innego źródła, nie z kabla.

Aktywność, którą ma zegarek, pokazuje się na jej liście **{{label activity.places.title}}** jako **{{label activity.places.watch.name}}**, w [wewnątrz aktywności](../../activities-and-the-map/inside-an-activity/). Pozostałe drogi Garmina opisano w [Garmin](../garmin/).
