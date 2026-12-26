---
title: "Polecenie veloq"
description: "Każde podpolecenie veloq, wspólne flagi, jak drukuje dla skryptów, kody wyjścia i gdzie trzyma sparowanie."
sidebar:
  order: 1
translatedFrom: f3053c897d4650db8c7d99219f2525fde770cd3c
claims:
  - says: Pairing again replaces the pairing, so a state file holds one phone.
    proof: modules/veloqrs/rust/veloq-link-client/src/saved.rs
  - says: The pairing is kept in the file named by --state, else VELOQ_STATE, else veloq/pairing.json in the platform's config folder.
    proof: modules/veloqrs/rust/veloq-cli/src/link.rs#state_path
  - says: The command exits with 0 when done or when there is nothing to send, 1 on an error, and 2 when an import was declined or stored nothing.
    proof: modules/veloqrs/rust/veloq-cli/src/main.rs
  - says: With --json an error is printed on standard output as an object with the event error and a message.
    proof: modules/veloqrs/rust/veloq-cli/src/main.rs#finish
  - says: With --json each line is one event, and the events are scanned, sending, building, reading, importing, waiting, resumed, preview, declined, imported, watched and exported.
    proof: modules/veloqrs/rust/veloq-cli/src/report.rs
  - says: A waiting event says why, as background, dropped, silent or locked.
    proof: modules/veloqrs/rust/veloq-cli/src/report.rs
  - says: The command reads FIT, GPX and TCX files, loose or inside ZIP, GZ, TAR and TGZ archives, and a folder of them.
    proof: modules/veloqrs/rust/veloq-cli/src/scan.rs
  - says: veloq get refuses a method that writes, and veloq call runs any method.
    proof: modules/veloqrs/rust/veloq-cli/src/args.rs
  - says: veloq pair asks for the import right unless told otherwise, and always adds the read right.
    proof: modules/veloqrs/rust/veloq-cli/src/args.rs
  - says: The export forms are fit, gpx, table and decrypted, and the command has no sealed form.
    proof: modules/veloqrs/rust/veloq-cli/src/args.rs
  - says: Export takes a period with --since and --until and sport families with --sports.
    proof: modules/veloqrs/rust/veloq-cli/src/args.rs
  - says: With --watch, a file is taken once its size and time have stayed the same for --settle seconds, and the folders are listed again every --rescan seconds.
    proof: modules/veloqrs/rust/veloq-cli/src/watch.rs
  - says: The command names itself to the phone as veloq-link-example.
    proof: modules/veloqrs/rust/veloq-link-client/src/lib.rs
---

`veloq` to polecenie dla komputera połączonego z twoim telefonem. Robi to, co strona Connect, z terminala, więc może siedzieć w skrypcie. Biblioteka zostaje na telefonie, a każde polecenie prosi o to, czego potrzebuje.

{{diagram import-from-a-folder}}

## Łączenie

`veloq pair` pokazuje w terminalu kod QR. Otwórz **{{label remoteLink.title}}** na telefonie i zeskanuj go w ciągu {{fact link.pairingSeconds}} sekund. Zanim cokolwiek zostanie udostępnione, telefon pyta, co komputer może robić.

{{walk settings-linked-devices}}

`--scope` wymienia, o co prosić poza czytaniem, spośród `read`, `import`, `edit` i `delete`. Bez niego polecenie prosi o `import`, a czytanie jest zawsze dodawane.

Sparowanie jest trzymane w pliku, jeden telefon na plik. Ponowne sparowanie je zastępuje. `--state` wskazuje inny plik, więc dwa telefony potrzebują dwóch plików stanu. `veloq agent --pair` trzyma sparowanie agenta we własnym pliku, obok tego. Połączenie wygasa po {{fact link.idleDays}} dniach bez łączenia się, a każde połączenie je odnawia.

## Podpolecenia

| Polecenie | Co robi |
|---|---|
| `veloq pair` | Łączy ten komputer z telefonem. |
| `veloq phones` | Wypisuje telefony ogłaszające połączenie w tej sieci i sparowany. `--listen` ustawia, przez ile sekund nasłuchiwać. |
| `veloq import PATH...` | Skanuje ścieżki, wysyła to, czego telefonowi brakuje, pokazuje podgląd z telefonu i pyta. |
| `veloq export --form FORM DIR` | Zapisuje bibliotekę do folderu. |
| `veloq get METHOD [JSON]` | Pyta telefon o jeden odczyt. Metoda, która zapisuje, jest odrzucana. |
| `veloq call METHOD [JSON]` | Wywołuje dowolną metodę, odczyty i zapisy. |
| `veloq methods` | Wypisuje każdą metodę, prawo, którego wymaga, i co robi. |
| `veloq dash` | [Panel w terminalu](../the-terminal-dashboard/). |
| `veloq agent` | [Serwer dla agenta](../giving-an-agent-your-library/), który tylko czyta. `--pair` najpierw łączy agenta. |
| `veloq connect` | Serwuje stronę Connect z tego komputera. |
| `veloq relay` | Uruchamia [własny przekaźnik](../../../connect/advanced/running-your-own-relay/). |

`veloq --help` i `veloq SUBCOMMAND --help` wypisują każdą flagę.

### Flagi wspólne dla każdego polecenia

`--json` drukuje jeden obiekt JSON w wierszu, `--phone ADDR:PORT` podaje bezpośredni adres telefonu (albo `VELOQ_LINK_PHONE`) do wypróbowania przed przekaźnikiem, `--relay` i `--stun` wskazują własny przekaźnik lub serwer STUN, `--direct-only` nigdy nie używa przekaźnika, `--state` wskazuje plik sparowania, a `--wait-limit` ustawia, ile sekund czekać na powrót telefonu. Bez `--wait-limit` polecenie czeka w nieskończoność.

## Import

`veloq import` przyjmuje foldery, pliki i archiwa plików FIT, GPX i TCX. Pyta telefon, które pliki już ma, i wysyła tylko resztę. Telefon je skanuje i pokazuje podgląd, który potwierdzasz, albo potwierdza go za ciebie `--yes`. Telefon musi być otwarty i odblokowany, żeby aktywności wylądowały.

`veloq import --watch --yes DIR` działa dalej i importuje każdy plik, który się pojawi lub zmieni, bez podglądu, więc wymaga `--yes`. Plik jest brany, gdy jego rozmiar i czas pozostają takie same przez `--settle` sekund (domyślnie 2), a foldery są wypisywane od nowa co `--rescan` sekund (domyślnie 10) dla dysków, które nie wysyłają powiadomień o zmianach. Każdy plik kończy jako sent, held, duplicate, unreadable, rejected lub waiting.

## Eksport

`veloq export` zapisuje `fit`, `gpx`, `table` lub `decrypted`, co odpowiada na stronie Connect plikom FIT, plikom GPX, tabeli aktywności i otwartemu archiwum. Nie ma formy zapieczętowanej, którą mają strona i Python. `--since` i `--until` przyjmują dzień jako `YYYY-MM-DD`, czytany jako zegar ścienny, według którego aktywność nagrano, bez przesunięcia o strefę tego komputera, albo sekundy na tym samym zegarze, a `--sports` przyjmuje rodziny sportów spośród Ride, Winter, Run, Water, Foot, Strength i Other.

## Wyjście i kody wyjścia

Postęp idzie na standardowe wyjście błędów, a wyniki na standardowe wyjście. Z `--json` każdy wiersz to jedno zdarzenie: `scanned`, `sending`, `building`, `reading`, `importing`, `waiting`, `resumed`, `preview`, `declined`, `imported`, `watched` lub `exported`. Zdarzenie `waiting` mówi dlaczego: `background`, `dropped`, `silent` lub `locked`. `locked` to zapis, gdy telefon nie jest przed tobą, a otwarcie Veloq pozwala mu iść dalej.

| Kod | Znaczy |
|---|---|
| 0 | Gotowe albo nie ma nic do wysłania |
| 1 | Błąd, jako tekst na standardowym wyjściu błędów albo jako zdarzenie `error` na standardowym wyjściu z `--json` |
| 2 | Import został odrzucony albo niczego nie zapisał |

Dla telefonu połączenie polecenia jest wyświetlane jako `veloq-link-example`.
