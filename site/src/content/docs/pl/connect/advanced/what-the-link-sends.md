---
title: "Co wysyła połączenie"
description: "Co przechodzi między telefonem a komputerem, co widzi każdy pomocnik po drodze i co wolno połączonemu urządzeniu."
sidebar:
  order: 3
translatedFrom: 7e0fb78b2964c69974f6a7bcf57173cd8b5d26b0
claims:
  - says: Pairing proofs are an HMAC-SHA256 under the invitation's secret over the role and both certificate fingerprints, and each end then holds the other's fingerprint.
    proof: modules/veloqrs/rust/veloq-link/src/pairing.rs#proof
  - says: The relay's rooms hold two peers, take only offer, answer, ice and bye messages, and cap a message and the number a peer may send.
    proof: oauth-proxy/src/link/room.ts#SETUP_TYPES
  - says: A third peer joining a room pushes out the oldest.
    proof: oauth-proxy/src/link/room.ts#MAX_PEERS
  - says: A wake is a push the phone can answer for a few seconds, and the worker allows two quiet wakes a minute, six an hour and one visible wake a day for each link.
    proof: oauth-proxy/src/link/wake.ts#WAKE_LIMITS
  - says: A push waits at most a minute for the phone.
    proof: oauth-proxy/src/link/wake.ts#PUSH_TTL_SECS
  - says: The visible wake on an iPhone carries a fixed text and no device name or data.
    proof: oauth-proxy/src/link/wake.ts
  - says: The page's content security policy lets it talk to itself, the helper server and the map and elevation tile hosts.
    proof: web/connect/index.html
  - says: The country shown beside a connection is looked up on the phone from a table inside the app, so nothing is sent to an outside lookup, and it is approximate.
    proof: modules/veloqrs/rust/veloqrs/src/remote/country.rs
  - says: A connection holds sixteen asks outstanding and answers busy to more.
    proof: modules/veloqrs/rust/veloq-link/src/request.rs#MAX_OUTSTANDING
  - says: Reading is always given, and the right to edit, to import and to delete are each a switch on the phone, with deleting starting off.
    proof: src/features/settings/components/PairingAskSheet.tsx
  - says: No method deletes an activity.
    proof: web/connect/methods.json
  - says: The phone writes only when Veloq is in front of the athlete, and a write while the phone is locked answers that the phone is locked.
    proof: modules/veloqrs/rust/veloqrs/src/remote/service.rs
---

Connect nie ma serwera, który trzymałby twoją bibliotekę. Strona, polecenie `veloq` i pakiet Pythona rozmawiają z telefonem jednym zaszyfrowanym kanałem między dwoma urządzeniami. Ta strona wylicza, co jeszcze jest w to zaangażowane i co każdy element widzi.

{{diagram linking-a-computer}}

## Tworzenie połączenia

Komputer pokazuje zaproszenie, kod QR, który trwa {{fact link.pairingSeconds}} sekund. Telefon go skanuje i pyta cię, co urządzenie może robić, zanim cokolwiek zostanie udostępnione.

Obie strony dowodzą potem, że znają sekret zaproszenia. Każdy dowód to HMAC-SHA256 pod tym sekretem nad rolą nadawcy i obiema odciskami certyfikatów, więc dowód zrobiony dla jednej strony nigdy nie przejdzie jako dowód drugiej. Każdy koniec zachowuje potem odcisk drugiego i odrzuca certyfikat, który się nie zgadza, więc obcy na przekaźniku nie może zająć miejsca żadnego z nich. Wpisany kod jest słabszy niż kod QR, którego sekret to 32 losowe bajty, jakich przekaźnik nigdy nie widzi: kod ma 60 bitów, a przekaźnik zna pokój, który wskazuje, więc każde zgadnięcie jest drogie dzięki rozciągnięciu kodu przez Argon2id, zanim wyprowadzi się z niego pokój i sekret. Przekaźnik, który wyliczy kod, nadal może zająć miejsce któregokolwiek końca dla tego sparowania.

Sekret jest zużywany przy pierwszym użyciu, dobrym czy złym dowodzie. Połączenie trwa potem {{fact link.idleDays}} dni od ostatniego połączenia się, a każde połączenie je odnawia.

## Kto co widzi

| Pomocnik | Widzi | Nigdy nie widzi |
|---|---|---|
| Pokój przekaźnika, pod `{{fact hosts.relay}}` | Ofertę, odpowiedź, kandydatów na połączenie i pożegnanie oraz adresy obu końców, gdy pokój jest otwarty | Żadnych danych biblioteki. Kanał jest zaszyfrowany między dwoma urządzeniami |
| Zapis wybudzenia | Klucz wybudzenia, token push telefonu, jego platformę, termin ważności i czasy ostatnich wybudzeń | Imion, aktywności, tego, kim jesteś |
| Usługa push | Że wybudzenie zostało wysłane, a na iPhonie stały tekst „A linked browser is asking to connect” | Nazwy urządzenia ani żadnych danych |
| Serwer STUN, `{{fact hosts.stun}}` | Jedno sprawdzenie adresu | Niczego innego |
| `veloq.fit` | Że pobrano stronę statyczną. Dostarcza też kod strony przy każdej wizycie | Niczego, co idzie przez połączenie, chyba że host zostanie przejęty: pisze kod, który czyta bibliotekę |

Strona pod `veloq.fit/connect` jest budowana z wydania i sprawdzana codziennie. Każde wdrożenie zapisuje podpisaną listę SHA-256 każdego pliku, a codzienne zadanie czyta działającą stronę z powrotem i zgłasza błąd przy każdej różnicy. To wykrywa zmienioną stronę. Nie zatrzymuje jej i pomija stronę serwowaną tylko jednej przeglądarce. Żeby w ogóle nie ufać hostowi, uruchom `veloq connect`, który serwuje stronę z twojego własnego komputera.

Pokój mieści dwóch uczestników, a trzeci, który dołącza, wypycha najstarszego. Przyjmuje cztery rodzaje komunikatów, ogranicza rozmiar komunikatu i liczbę, jaką może wysłać każdy uczestnik, i zamyka się po dziesięciu minutach, więc nie posłuży jako rura do czegokolwiek innego.

Polityka bezpieczeństwa treści strony pozwala jej sięgać do siebie, do serwera pomocniczego oraz do hostów kafelków mapy i wysokości, i do niczego więcej.

Telefon i komputer w jednej sieci mogą połączyć się w ogóle bez przekaźnika, a wtedy połączenie pokazuje **{{label connectPage.connection.pathDirect}}**. Przez internet pokazuje **{{label connectPage.connection.pathInternet}}**. Połączenie, które przedstawił przekaźnik, mówi, że zostało nawiązane przez **{{label connectPage.connection.setUpRelay}}**, jakąkolwiek drogą potem biegnie. Przekaźnik przekazuje tylko konfigurację: **{{label remoteLink.howRelay}}** Nie ma przekazywania danych przez przekaźnik, więc jeśli oba urządzenia nie utworzą bezpośredniej drogi, połączenie nie działa.

## Wybudzanie telefonu

Połączona przeglądarka trzyma własną kopię i może poprosić telefon o wysłanie tego, co się zmieniło, nawet gdy Veloq nie jest otwarte. To push, a worker trzyma klucz wybudzenia i token push telefonu tak długo, jak trwa połączenie. Ogranicza połączenie do dwóch cichych wybudzeń na minutę i sześciu na godzinę oraz jednego widocznego wybudzenia, czyli powiadomienia do stuknięcia, na dobę. Push czeka na telefon najwyżej minutę.

Telefon odpowiada przez kilka sekund i tylko czyta. Zapisy wymagają Veloq przed tobą, bo zmiana przez połączenie powinna być taka, którą widzisz. Zapis przy zablokowanym telefonie jest odrzucany, a strona mówi, żeby otworzyć Veloq na telefonie. Dopóki komputer jest połączony, ekran telefonu się nie wygasza.

## Co wolno połączonemu urządzeniu

Każde połączenie ma cztery prawa, ustawiane na telefonie przy jego tworzeniu i zmieniane potem w **{{label remoteLink.title}}**. Czytanie jest zawsze nadane. Edycja, import i usuwanie to przełączniki, a usuwanie startuje jako wyłączone.

| Prawo | Pozwala |
|---|---|
| Read | Czytać bibliotekę, eksportować ją i kończyć własne połączenie |
| Edit | Zmieniać nazwy, wykluczać oraz zmieniać ustawienia i odcinki |
| Import | Wprowadzać pliki aktywności |
| Delete | Usuwać odcinki, etykiety i treningi siłowe |

Żadna metoda nie usuwa aktywności, bez względu na prawa. Zestaw metod to te {{fact link.methodCount}}, które wypisuje [dokumentacja API połączenia](/api/), w protokole {{fact link.protocol}}.

Połączenie trzyma naraz szesnaście zapytań i na więcej odpowiada **busy**, a każda lista jest czytana stronami.

Kraj obok każdego połączenia na telefonie jest sprawdzany z tabeli wewnątrz aplikacji, więc żadna zewnętrzna usługa nie jest pytana, i jest przybliżony: zapisuje, gdzie blok adresów został po raz pierwszy przydzielony.
