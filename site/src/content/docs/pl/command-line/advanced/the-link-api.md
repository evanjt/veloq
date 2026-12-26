---
title: "API połączenia"
description: "Jak nazywają się i jak są dopuszczane metody telefonu, wersje protokołu, limity jednego połączenia, błędy, które może zwrócić wywołanie, i czego połączenie nie oferuje."
sidebar:
  order: 5
translatedFrom: 29dd3e1fa09587a6532617d669453de0e9e3a1fb
claims:
  - says: Every method has a name, a right it needs, whether it writes, and a description, and the table is generated from the engine's.
    proof: web/connect/methods.json
  - says: The generated schema files are produced from the engine's table of methods.
    proof: scripts/generate-link-schema.mjs
  - says: The phone and a client each name a range of protocol versions in link.hello and speak the highest both hold.
    proof: modules/veloqrs/rust/veloq-link/src/request.rs
  - says: Replies are binary frames from protocol version 3.
    proof: modules/veloqrs/rust/veloq-link/src/request.rs#FRAMED_FROM
  - says: A frame carries up to 16 KiB behind a 10-byte header, and a reply over a size is gzipped first.
    proof: modules/veloqrs/rust/veloq-link/src/frames.rs
  - says: A connection holds sixteen asks outstanding and answers busy to the next.
    proof: modules/veloqrs/rust/veloq-link/src/request.rs#MAX_OUTSTANDING
  - says: An export is read at most 1 MiB at a time.
    proof: modules/veloqrs/rust/veloq-link/src/request.rs#EXPORT_READ_BYTES
  - says: A list answers at most 100 rows a page.
    proof: modules/veloqrs/rust/veloqrs/src/remote/protocol/params.rs#MAX_PAGE
  - says: A request on a device that holds no link is refused as not linked.
    proof: modules/veloqrs/rust/veloqrs/src/remote/scope.rs
  - says: A call for a right the device was not given is refused as not permitted, naming the missing right.
    proof: modules/veloqrs/rust/veloqrs/src/remote/tests/scope.rs
  - says: A write while the phone is locked answers phone locked.
    proof: modules/veloqrs/rust/veloqrs/src/remote/service.rs#PHONE_LOCKED
  - says: A device always holds the read right, and the athlete adds edit, import and delete.
    proof: modules/veloqrs/rust/veloqrs/src/remote/scope.rs
  - says: A pairing with no common protocol version is answered version.
    proof: modules/veloqrs/rust/veloq-link/src/request.rs#VERSION
  - says: A method the phone does not have is answered unknown method.
    proof: modules/veloqrs/rust/veloqrs/src/remote/pairing.rs
  - says: A request with an id a frame cannot carry is refused as bad id.
    proof: modules/veloqrs/rust/veloq-link/src/request.rs#BAD_ID
---

Wszystko, co robią strona Connect, polecenie `veloq` i pakiet Pythona, jest wywołaniem metody o danej nazwie na telefonie. Ta strona to to, co powinien wiedzieć autor skryptu o tych wywołaniach. To nie jest interfejs webowy: telefon nie podaje adresu, na który można wysłać żądanie.

## Bez adresu internetowego

Nie ma interfejsu HTTP ani REST i nie ma serwera na twoim komputerze, który trzyma twoje dane. Skrypt sięga do telefonu przez [polecenie `veloq`](../the-veloq-command/), [pakiet Pythona](../scripts-in-python-and-a-shell/) albo klienta w Ruście, a każde z nich trzyma zaszyfrowane połączenie opisane w [co wysyła połączenie](../../../connect/advanced/what-the-link-sends/).

## Metody

Metoda ma nazwę, na przykład `feed.page`, prawo, którego wymaga, informację, czy zapisuje, i opis. `veloq methods` wypisuje każdą metodę na telefonie wraz z jej prawem, a `veloq get METHOD '{"limit":5}'` i `veloq call` uruchamiają jedną z parametrami jako JSON.

Tabelę prowadzi silnik. Lista metod, typy TypeScriptu i schemat JSON są z niej generowane, więc metoda dodana w silniku pojawia się we wszystkich trzech.

Każde wywołanie wymaga jednego z czterech praw, które nadajesz przy sparowaniu:

| Prawo | Pozwala urządzeniu |
|---|---|
| read | Wykonywać każdy odczyt i eksportować bibliotekę. Urządzenie zawsze je ma |
| edit | Zmieniać nazwy, wykluczać, zmieniać ustawienia i edytować odcinki |
| import | Wprowadzać pliki aktywności |
| delete | Usuwać odcinek, trening siłowy lub etykietę ze wszystkich aktywności |

Żadna metoda nie usuwa aktywności.

## Wersje protokołu

Telefon i klient podają w `link.hello`, które wysyła się jako pierwsze, najnowszą i najstarszą wersję, którą mówią, i rozmawiają najwyższą wspólną. Obecna wersja to {{fact link.protocol}}, a najstarsza, na którą telefon jeszcze odpowiada, to {{fact link.oldestProtocol}}. Klient starszy niż najstarsza wersja telefonu albo telefon starszy niż klient dostaje informację, że trzeba zaktualizować.

Od wersji 3 odpowiedź to zestaw ramek binarnych: każda niesie do 16 KiB za 10-bajtowym nagłówkiem, a długa odpowiedź jest kompresowana gzipem, zanim zostanie pocięta.

## Limity

- Połączenie trzyma {{fact link.asksOutstanding}} niezałatwionych zapytań. Następne dostaje odpowiedź `busy` i nie jest wykonywane.
- Lista odpowiada najwyżej {{fact link.pageRows}} wierszami na stronę. Poproś o następną stronę, żeby czytać dalej.
- Eksport czyta się najwyżej po 1 MiB naraz.

## Błędy

| Odpowiedź | Znaczy |
|---|---|
| `not linked` | Telefon nie ma połączenia dla tego urządzenia albo połączenie zostało zakończone |
| `not permitted: this device has no X scope` | Wywołanie wymaga prawa, którego urządzenie nie dostało |
| `phone locked` | Zapis, gdy Veloq nie jest przed tobą na telefonie |
| `unknown method: NAME` | Telefon nie ma metody o takiej nazwie |
| `busy` | {{fact link.asksOutstanding}} zapytań było już niezałatwionych |
| `bad id` | Identyfikator żądania jest taki, którego ramka nie może unieść |
| `version` | Oba końce nie mają wspólnej wersji protokołu |
