---
title: "Uprawnienia"
description: "Każde uprawnienie, o które Veloq prosi telefon, kiedy prosi i co robi bez każdego z nich."
sidebar:
  order: 4
translatedFrom: cb12437316414079ad3f8146a965fc3b4d644c1f
claims:
  - says: Veloq installs on iOS and Android versions from a floor set in the build.
    proof: app.json#deploymentTarget
  - says: The iPhone prompts say why each permission is asked, and the camera, local network, Face ID and Bluetooth reasons are the app's own words.
    proof: src/plugins/nativeStrings.js#INFO_PLIST_STRINGS
  - says: The Android build declares location, a location foreground service, network state, notifications, vibration and Health Connect reads, and blocks audio recording, drawing over other apps and the old storage permissions.
    proof: app.json#blockedPermissions
  - says: Calendar writing and activity writing on intervals.icu are asked together, on the Keep my plan in step switch's own tap, and sign-in asks for read access only.
    proof: src/features/settings/components/PlanExchangeGroup.tsx
  - says: Android 12 and later scan for Bluetooth sensors with no location grant, and the older Bluetooth permissions stop at Android 11.
    proof: src/plugins/with-android-bluetooth.js#configureManifest
  - says: The Always location prompt is asked once, on iPhone only, after an activity started from a quick-start surface is running.
    proof: src/features/recording/hooks/useAlwaysLocationPrompt.ts#useAlwaysLocationPrompt
  - says: An Android recording is a foreground service on the foreground grant alone, with no background location.
    proof: src/features/recording/hooks/useAlwaysLocationPrompt.ts
  - says: Health Connect reads are the twelve permissions the manifest declares.
    proof: src/plugins/with-android-health-connect.js
  - says: The Apple Health entitlement is read only.
    proof: src/plugins/with-ios-health.js
  - says: The camera scans the QR code of a Nextcloud app password and a link code.
    proof: src/features/settings/components/LinkedDevices.tsx#QrScanner
  - says: Face ID, Touch ID, a fingerprint or the phone's PIN is asked before the recovery key is shown, and to open Veloq when App lock is on.
    proof: src/shared/app/deviceAuthentication.ts
---

Veloq prosi o uprawnienie w chwili, gdy funkcja go potrzebuje, a nie przy starcie, i działa bez tych, których odmówisz, poza miejscami, gdzie tabela mówi, co się wtedy zatrzymuje.

Veloq działa na {{fact os.iosMin}} i nowszym na iPhonie oraz na Androidzie {{fact os.androidMin}} i nowszym.

| Uprawnienie | iPhone | Android | Pytanie pada, gdy |
|---|---|---|---|
| Lokalizacja | Podczas używania aplikacji. Zawsze pada raz, przy starcie z Siri, Centrum sterowania albo widżetu | Podczas używania aplikacji | Zaczynasz nagrywanie albo prosisz o swoją pozycję na mapie |
| Bluetooth | Tak | Skanowanie i łączenie | Parujesz czujnik |
| Aparat | Tak | Tak | Skanujesz hasło aplikacji Nextcloud albo kod komputera, który łączysz |
| Powiadomienia | Tak | Tak | Włączasz powiadomienia |
| Zdrowie | Apple Health, tylko odczyt | Health Connect, tylko odczyt | Dodajesz je jako źródło |
| Sieć lokalna | Tak | Nie pytane | Komputer w twojej sieci szuka telefonu, żeby się połączyć |
| Face ID, odcisk palca albo PIN | Face ID lub Touch ID, a w ostateczności kod | Odcisk palca lub PIN | Pokazujesz klucz odzyskiwania albo otwierasz Veloq z włączoną blokadą aplikacji. Na telefonie bez blokady o nic się nie pyta |

Nowszy iPhone może też wymagać Face ID dla dowolnej aplikacji z ekranu początkowego. To własna blokada telefonu, osobna od [blokady aplikacji](../../../backup-and-privacy/app-lock/) Veloq.

## intervals.icu

To uprawnienie na twoim koncie intervals.icu, a nie na telefonie. Logowanie przez OAuth prosi o dostęp do odczytu aktywności, samopoczucia, kalendarza i ustawień, i o nic więcej.

| Uprawnienie | Kiedy o nie pytamy | Do czego służy |
|---|---|---|
| Zapis aktywności | Twoje pierwsze nagranie albo przełącznik poniżej | Wysyłanie nagrania i wysyłanie parowań |
| Zapis kalendarza | Włączenie **{{label planExchange.switch}}** | Wysyłanie własnych wpisów planu i zmian |

Oba uprawnienia są proszone razem, na jednej stronie, przez stuknięcie samego przełącznika. Odmowa zapisu kalendarza zostawia przełącznik wyłączony. Odmowa zapisu aktywności wysyła wpisy i zostawia parowania w Veloq. Klucz API osobisty ma już oba i nie pokazuje strony. Zobacz [wymianę planów](../../../sources/exchanging-plans/).

## Lokalizacja

Nagrywanie używa jej do narysowania twojego śladu, a mapy do pokazania, gdzie jesteś. Na iPhonie **Zawsze** jest opcjonalne i pada raz, gdy działa aktywność rozpoczęta z powierzchni szybkiego startu. Jeśli odmówisz, każda aktywność rozpoczęta w aplikacji nadal się nagrywa na zgodzie Podczas używania.

Android nie ma w Veloq lokalizacji w tle. Nagranie to usługa pierwszoplanowa, która pokazuje powiadomienie, dopóki aktywność trwa, i działa na samej zgodzie pierwszoplanowej.

## Bluetooth

Veloq łączy się z czujnikami tętna, mocy i kadencji. Na Androidzie 12 i nowszym skanowanie nie potrzebuje zgody na lokalizację. Na Androidzie 11 i starszym Veloq używa starszych uprawnień Bluetooth, które deklaruje tylko dla tych wersji, i obowiązują je własne zasady Androida. Telefon bez sprzętu Bluetooth nadal uruchamia Veloq, a ekran czujników mówi o tym wprost.

## Aparat

Do dwóch kodów: kodu QR hasła aplikacji Nextcloud, gdy ustawiasz kopię przez WebDAV, i kodu komputera, gdy go łączysz. Nie nagrywa dźwięku.

## Zdrowie

Na iPhonie Veloq czyta z Apple Health treningi, razem z ich trasami, tętnem, mocą, kadencją, prędkością i dystansem, a przy włączonym samopoczuciu także tętno spoczynkowe, zmienność rytmu serca, sen, wagę i kroki. Na Androidzie Health Connect daje to samo przez uprawnienia odczytu, które Veloq deklaruje: ćwiczenia i ich trasy, tętno, moc, prędkość, dystans, przewyższenie, tętno spoczynkowe, zmienność rytmu serca, sen, wagę i starszą historię. Veloq prosi o odczyt z obu i nie deklaruje zapisu.

## O co Veloq prosi Androida, żeby nie miał

Veloq blokuje uprawnienia do nagrywania dźwięku, rysowania nad innymi aplikacjami oraz czytania i zapisywania we wspólnej pamięci. To własny selektor plików telefonu pozwala Veloq czytać plik, który wybierzesz.

## Sieć lokalna i klucz odzyskiwania

Komputer w tej samej sieci znajduje twój telefon przez sieć lokalną, a iOS najpierw cię o to pyta. Klucz odzyskiwania jest pokazywany po tym, jak własna blokada telefonu potwierdzi, że to ty, tam gdzie blokada jest ustawiona.
