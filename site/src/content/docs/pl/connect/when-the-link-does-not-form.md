---
title: "Gdy połączenie się nie tworzy"
description: "Co znaczy każdy komunikat na stronie i co z nim zrobić."
sidebar:
  order: 5
translatedFrom: f82f5a47e2284351352743020d27e82c38931bba
claims:
  - says: Writes need Veloq in front on the phone, and a write while it is locked answers that the phone is locked.
    proof: modules/veloqrs/rust/veloqrs/src/remote/service.rs#PHONE_LOCKED
  - says: A wake lets the phone answer reads for a short window while Veloq is not open.
    proof: src/features/settings/lib/deviceLink/remoteLink.ts#WAKE_WINDOW_MS
  - says: There is no relay of data, so if the two devices cannot form a direct path the link does not work.
    proof: modules/veloqrs/rust/veloq-link/src/lib.rs
  - says: A link code lasts two minutes and can be used once.
    proof: modules/veloqrs/rust/veloq-link/src/pairing.rs#PAIRING_TTL_SECS
  - says: A link lapses after thirty days without a connection.
    proof: modules/veloqrs/rust/veloq-link/src/pairing.rs#LINK_TTL_SECS
  - says: A page and a phone that do not speak the same version of the link say which one to update.
    proof: web/connect/link.ts
  - says: Clearing the browser's data makes the page forget its link.
    proof: web/connect/session.ts
---

Większość tego, co psuje się w Connect, to jedna z trzech rzeczy: telefon nie jest otwarty, kod się zestarzał albo oba urządzenia nie mogą się znaleźć. Poniższe komunikaty to słowa ze strony i z telefonu.

{{walk connect-read-errors}}

## Strona i telefon

| Widzisz | Znaczy | Co zrobić |
|---|---|---|
| **Otwórz Veloq na telefonie i zostaw go odblokowanego** | Telefon nie odpowiada. | Otwórz Veloq i zostaw go na wierzchu. Strona połączy się sama. |
| **Otwórz Veloq na telefonie, żeby to zmienić** | Odczyty mogą pochodzić z kopii albo z krótkiego wybudzenia, ale zmiana potrzebuje aplikacji na wierzchu. | Otwórz Veloq na telefonie i zrób to jeszcze raz. |
| **Potrzebuje twojego telefonu** | Tej strony nie ma w kopii na tym komputerze. | Otwórz Veloq na telefonie. |
| **Nieprawidłowy kod połączenia albo wygasł**, na telefonie | Kod ma ponad {{fact link.pairingSeconds}} sekund albo został użyty. | Weź nowy kod ze strony i zeskanuj jeszcze raz. |
| **Zaktualizuj Veloq na telefonie** | Telefon jest starszy, niż strona potrafi obsłużyć. | Zaktualizuj Veloq, potem przeładuj stronę. |
| **Przeładuj tę stronę** | Telefon jest nowszy niż strona. | Przeładuj. Jeśli zostaje, nowsza strona nie jest jeszcze online. |
| **Ta przeglądarka nie może połączyć się z telefonem** | Przeglądarka nie może nawiązać połączenia ani zachować swojego klucza. | Użyj aktualnego Chrome, Edge albo Firefoxa. |
| **Ta przeglądarka zapomniała swoje połączenie** | Jej zapisane dane zostały wyczyszczone. | Zeskanuj jeszcze raz. |

{{walk connect-phone-behind}}

## Połączone, ale strona czeka

Połączenie do większości rzeczy potrzebuje otwartego telefonu. Czytanie z kopii działa bez niego, a push może na kilka sekund wybudzić telefon, żeby przyniósł to, co się zmieniło. Zapisy, importy i eksporty zawsze potrzebują Veloq otwartego i na wierzchu.

Na iPhonie wybudzenie, które nie zostanie dostarczone, pokazuje zamiast tego powiadomienie do stuknięcia.

Po rozłączeniu na telefonie albo gdy telefon przez jakiś czas był poza zasięgiem, strona oferuje **Powiadom telefon**. Prosi pomocnika o pokazanie powiadomienia na telefonie, które stukasz, żeby otworzyć Veloq. Strona mówi, kiedy prośba została wysłana. Pomocnik pozwala na jedno takie powiadomienie dziennie dla każdego połączenia, więc drugie naciśnięcie tego samego dnia jest odrzucane i strona o tym mówi.

## Oba urządzenia nie mogą się znaleźć

Veloq nie używa serwera do przenoszenia twoich danych. Urządzenia spotykają się przez pomocnika, który je przedstawia, a potem rozmawiają bezpośrednio. Jeśli bezpośrednia ścieżka się nie utworzy, połączenie nie działa i nie ma zapasowego przekaźnika.

- Najpierw podłącz oba do tego samego Wi-Fi. Własna rada strony, gdy nie może dotrzeć do telefonu, jest taka sama.
- W **{{label remoteLink.title}}**, **{{label remoteLink.advancedTitle}}**, sprawdź, że **{{label remoteLink.directTitle}}** jest włączone. Domyślnie jest. Telefon pokazuje tam każdy adres, na którym odpowiada, każdy z własnym **{{label remoteLink.directAddressCopy}}**.
- Przez VPN telefon ma więcej niż jeden adres, a komputer sięga tylko do niektórych. Gdy strona mówi, że telefon nie odpowiedział, oferuje pole na adres: wpisz taki, który pokazuje telefon, a strona wybierze go od razu. Polecenie `veloq` przyjmuje ten sam adres przez `--phone ADDR:PORT`.
- Sieć firmowa albo gościnna, która izoluje urządzenia od siebie, blokuje bezpośrednią ścieżkę.
- Sięganie do domowego komputera z telefonu na danych komórkowych nie zostało zmierzone, więc Veloq tego nie obiecuje.

## Połączenie, które zniknęło

Połączenie wygasa po {{fact link.idleDays}} dniach bez łączności. Strona potrzebuje wtedy nowego skanowania. Możesz też usunąć przeglądarkę na telefonie w **{{label remoteLink.title}}**, a strona poprosi o ponowne połączenie.

[Łączenie komputera](../linking-a-computer/) ma kroki.
