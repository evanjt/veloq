---
title: "Łączenie komputera"
description: "Zeskanuj jeden kod, a przeglądarka może czytać twoją bibliotekę. Co stuknąć na każdym końcu, o co jesteś pytany i jak to cofnąć."
sidebar:
  order: 2
translatedFrom: 295030c1752493f652d1075a93468799bcc89471
claims:
  - says: A removed computer's name and its changes stay for ninety days unless cleared, and its deletes, imports and exports stay for ninety days.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/link/devices.rs#REMOVED_KEEP_DAYS
  - says: Connect is not behind an experimental switch, and Linked devices is always in Settings.
    proof: src/features/settings/screens/SettingsTabScreen.tsx
  - says: A link code lasts two minutes and can be used once.
    proof: modules/veloqrs/rust/veloq-link/src/pairing.rs#PAIRING_TTL_SECS
  - says: A link lapses after thirty days without a connection, and each connection renews it.
    proof: modules/veloqrs/rust/veloq-link/src/pairing.rs#LINK_TTL_SECS
  - says: The phone asks what the browser may do before anything is shared, reading is always given, and deleting starts off.
    proof: src/features/settings/components/PairingAskSheet.tsx
  - says: The page keeps a copy of the library in the browser unless the athlete turns that off, and anyone who can use that browser can read it.
    proof: web/connect/session.ts#KEEP_COPY
  - says: A browser that is unlinked from the page can also be removed from the phone, and the phone can remove it on its own.
    proof: web/connect/shell/AccountMenu.tsx
  - says: The page says to use a current Chrome, Edge or Firefox where it cannot link.
    proof: src/i18n/locales/en-GB.json#unsupported
  - says: A day after a computer is linked, the phone posts one notification that names it and when it was linked, and removing the computer cancels that notification.
    proof: src/features/settings/lib/notifications/notificationService.ts#scheduleLinkNotice
---

Connect stawia twoją bibliotekę w przeglądarce na komputerze, podczas gdy sama biblioteka zostaje na telefonie. Łączenie to jedyny krok, który musi być pierwszy. Zajmuje minutę i nie trzeba zakładać konta.

## Na komputerze

Otwórz **veloq.fit/connect** w aktualnym Chrome, Edge albo Firefoxie. Strona pokazuje kod QR i trzy kroki.

{{walk connect-link}}

## Na telefonie

Otwórz **{{label settings.groupKeeps}}** w Ustawieniach, potem **{{label remoteLink.title}}**.

{{walk settings-linked-devices}}

Stuknij **{{label remoteLink.link}}**. Kamera otwiera się jako **{{label remoteLink.scanTitle}}**. Wyceluj ją w kod na komputerze. Telefon przyjmuje kod przez {{fact link.pairingSeconds}} sekund i tylko raz. Strona rysuje nowy, gdy czeka, a kod, który został użyty albo się zestarzał, jest odrzucany.

## O co jesteś pytany

Zanim cokolwiek zostanie udostępnione, telefon pyta, co przeglądarka może robić. Czytanie twojej biblioteki jest zawsze dane. Pozostałe to przełączniki, pokazane dla praw, o które poprosiła przeglądarka, a strona prosi o wszystkie. Edycja i import zaczynają włączone, a usuwanie wyłączone:

- **{{label remoteLink.allowEdit}}** pozwala zmieniać nazwy i ustawienia oraz odcinki.
- **{{label remoteLink.allowImport}}** pozwala wprowadzać pliki aktywności.
- **{{label remoteLink.allowDelete}}** pozwala usuwać odcinki, treningi siłowe i etykiety. Żadne prawo nie usuwa aktywności.

Stuknij **{{label remoteLink.confirm}}**, żeby połączyć, albo **{{label remoteLink.decline}}**, żeby przerwać. Przeglądarka jest nazwana swoją marką i systemem, na przykład Chrome na Windows. Możesz ją potem przemianować.

Po utworzeniu połączenia telefon może zapytać, czy Veloq może wysyłać powiadomienia. Tak połączona przeglądarka pyta telefon o to, co się zmieniło, gdy Veloq nie jest otwarty.

Dzień po połączeniu komputera telefon wysyła jedno powiadomienie, które nazywa go i dzień połączenia. Stuknięcie go otwiera stronę tego komputera, gdzie jest {{label remoteLink.remove}}. Usunięcie komputera anuluje powiadomienie.

## Co może zobaczyć

Połączona przeglądarka może czytać wszystko w twojej bibliotece, na co pozwalają jej prawa, a telefon pokazuje, kto czyta, gdy to się dzieje. Nie ma kopii na serwerze Veloq. Domyślnie strona trzyma kopię w przeglądarce, żeby nadal się otwierała, gdy telefonu nie ma, a menu konta ma przełącznik, żeby nie trzymać żadnej. Kopia jest zaszyfrowana kluczem trzymanym w tej samej pamięci przeglądarki, więc jest tak prywatna jak konto i dysk tego komputera: odczyta ją każdy, kto może używać tej przeglądarki. Na współdzielonym komputerze połącz tylko na jedno posiedzenie albo wyłącz kopię. Szczegóły tego, co przechodzi przez połączenie, są w [co wysyła połączenie](../advanced/what-the-link-sends/).

## Jak długo trwa

Połączenie wygasa po {{fact link.idleDays}} dniach bez łączności, a każda łączność je odnawia. Komputer, którego używasz co tydzień, zostaje połączony. Taki, który zostawisz na sezon, prosi o nowe skanowanie.

## Zabranie połączenia

Każdy koniec może je zakończyć.

- Na komputerze otwórz menu konta i wybierz **{{label connectPage.unlink}}**. Gdy telefon jest podłączony, okno oferuje usunięcie go także z telefonu. W przeciwnym razie telefon porzuca przeglądarkę, gdy jego połączenie wygaśnie, albo usuwasz ją tam. Strona i tak kasuje swoje klucze i swoją kopię.
- Na telefonie otwórz **{{label remoteLink.title}}**, wybierz urządzenie i **{{label remoteLink.remove}}**. Strona kasuje swoją kopię przy następnym połączeniu z telefonem albo gdy połączenie wygaśnie.

Żadne z tych niczego na twoim telefonie nie usuwa.

Usunięty komputer przechodzi do **{{label remoteLink.removedTitle}}** na dole listy, z tym, co zmienił. Jego nazwa zostaje do {{fact link.removedKeepDays}} dni, chyba że stukniesz **{{label remoteLink.removedClear}}**. Usunięcia, importy i eksporty, które zrobił, też zostają przez {{fact link.removedKeepDays}} dni.

## Jeśli się nie łączy

Zobacz [gdy połączenie się nie tworzy](../when-the-link-does-not-form/).
