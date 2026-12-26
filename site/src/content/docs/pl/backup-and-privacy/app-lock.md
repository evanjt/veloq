---
title: "Blokada aplikacji"
description: "Co blokada aplikacji zatrzymuje, co zostawia otwarte i jak ją włączyć."
sidebar:
  order: 10
translatedFrom: 5d68c35dbb147de0a785473d1eacc38f271d8732
claims:
  - says: App lock asks the phone's own unlock, and Veloq keeps no passcode of its own.
    proof: src/shared/app/deviceAuthentication.ts#appUnlock
  - says: Turning the lock on or off, or choosing a longer time away, asks for the unlock first, and a refusal changes nothing.
    proof: src/features/settings/components/AppLockSection.tsx#AppLockSection
  - says: The lock is a cover over the screens. The library file is plain SQLite and is not encrypted by the app.
    proof: modules/veloqrs/rust/veloqrs/Cargo.toml
  - says: The recorder is never covered, so a recording can be paused and saved while Veloq is locked.
    proof: src/shared/app/appLock.ts#lockCovers
  - says: A linked computer or browser can read while Veloq is locked, and cannot write until it is unlocked.
    proof: src/shared/app/appLock.ts#isFrontUnlocked
  - says: On Android 12 and older the lock blocks screenshots of Veloq while it is on.
    proof: modules/veloq-app-lock/android/src/main/java/com/veloq/applock/PictureRule.kt#pictureRule
  - says: With no screen lock set, the library and the recovery key are open to anyone holding the phone.
    proof: src/features/settings/hooks/useScreenLock.ts#useScreenLock
  - says: The storage note and the recovery key screen say whether the phone has a screen lock, and say nothing when the lock cannot be read.
    proof: src/features/settings/components/StorageStatsPanel.tsx#DeviceLockLine
---

Blokada aplikacji prosi o twarz, odcisk palca albo kod telefonu, gdy otwierasz Veloq. Jest wyłączona, dopóki jej nie włączysz, i nic w Veloq cię do tego nie namawia.

## Włącz ją

Otwórz **{{label settings.title}}**, potem **{{label appLock.settings.title}}** w sekcji **{{label settings.groupKeeps}}**. Włącz **{{label appLock.settings.switch}}**.

{{walk settings-app-lock}}

Telefon najpierw potwierdza, że to ty. Wyłączenie jej albo wybór dłuższej nieobecności pyta ponownie. Jeśli odmówisz, nic się nie zmienia. Telefon bez blokady ekranu jej nie użyje: najpierw ustaw kod, PIN albo wzór.

Wybierz, jak długo Veloq może zostać w tle, zanim zapyta ponownie: za każdym razem, gdy wracasz, albo po 1, 5 lub 15 minutach. Domyślnie to 1 minuta. Zamknięcie aplikacji zawsze pyta.

## Co zatrzymuje

Ktoś, kto trzyma twój odblokowany telefon, nie może przeglądać Veloq. Ekrany są ukryte, a także obraz Veloq w przełączniku aplikacji.

## Czego nie zatrzymuje

- **Plików.** Ukrywa ekrany. Nie szyfruje biblioteki na telefonie.
- **Nagrywania.** Rejestrator nigdy nie jest zasłonięty. Możesz wstrzymać, zatrzymać i zapisać aktywność bez odblokowywania. Ustawienia czujników i pamięci nadal czekają.
- **Widżetów i powiadomień.** Pokazują to, co dla nich wybrałeś.
- **Połączonych komputerów i przeglądarek.** Mogą nadal czytać. Nie mogą niczego zmienić, dopóki nie odblokujesz Veloq.
- **Zrzutów ekranu na Androidzie 12 i starszym.** Gdy blokada jest włączona, telefon nie może ich zrobić z Veloq. Nowsze wersje Androida nie są dotknięte.

## Blokada telefonu a biblioteka

Veloq nie szyfruje pliku biblioteki. To blokada ekranu twojego telefonu trzyma ją z dala od każdego, kto weźmie telefon do ręki. Notatka pod paskiem pamięci w **{{label settings.storage}}** mówi, w którym przypadku jesteś.

Bez ustawionej blokady ekranu każdy, kto trzyma telefon, może otworzyć Veloq i czytać bibliotekę. Może też pokazać klucz odzyskiwania, który o nic nie prosi. Ustaw kod, PIN albo wzór, żeby to zatrzymać.

Blokada nie zatrzymuje tego:

- **Telefonu z rootem** ani oprogramowania z takim samym dostępem jak Veloq.
- **Oprogramowania działającego jako Veloq.** Może czytać to, co czyta Veloq.
- **Specjalnego sprzętu**, użytego na telefonie odblokowanym od ostatniego restartu.

## Własna blokada iPhone'a

Nowszy iPhone może też wymagać Face ID dla dowolnej aplikacji, z ekranu początkowego. Ta blokada jest osobna od tej. Trzyma też zawartość aplikacji z dala od podglądów powiadomień, co opisuje przewodnik Apple o [blokowaniu lub ukrywaniu aplikacji](https://support.apple.com/guide/iphone/lock-or-hide-an-app-iph00f208d05/ios). Blokada Veloq nie dotyka powiadomień.
