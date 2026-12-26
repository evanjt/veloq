---
title: "Własny przekaźnik"
description: "Jak przedstawić telefon i komputer przez przekaźnik, który sam uruchamiasz, co to zmienia i co zostaje przy przekaźniku Veloq."
sidebar:
  order: 4
translatedFrom: d2b37f0fb4bffa0309506bf390410a5026465601
claims:
  - says: A relay introduces the two devices and carries no library data.
    proof: src/i18n/locales/en-GB.json#relayHint
  - says: veloq relay listens on every network address of the computer, on a port set by its listen flag.
    proof: modules/veloqrs/rust/veloq-cli/src/args.rs#RELAY_LISTEN
  - says: A relay address is a ws or wss address with a host and a path ending in a slash.
    proof: modules/veloqrs/rust/veloq-link/src/endpoints.rs
  - says: An invitation carries the relay choice to the phone so both ends meet at the same place.
    proof: modules/veloqrs/rust/veloq-link/src/endpoints.rs
  - says: veloq relay serves wss when given a PEM certificate chain and key, and refuses one without the other.
    proof: modules/veloqrs/rust/veloq-cli/src/args.rs#RelayCli
  - says: The phone's Relay address and STUN server fields are under Advanced on the Linked devices screen, and a blank field returns to Veloq's.
    proof: src/i18n/locales/en-GB.json#relayHint
  - says: The phone checks a relay address it is given and says whether it answered.
    proof: src/i18n/locales/en-GB.json#relayAnswered
  - says: veloq connect serves the Connect page from the computer itself, on a port that stays the same between runs, and the browser keeps its pairing per address.
    proof: modules/veloqrs/rust/veloq-cli/src/serve.rs#DEFAULT_PORT
  - says: The command's relay has no wake route, and the phone registers wakes only with Veloq's own helper server.
    proof: modules/veloqrs/rust/veloq-link/src/relay.rs
  - says: Veloq's helper server answers wake requests only for the origins it lists.
    proof: oauth-proxy/src/link/wake.ts#WAKE_ORIGINS
  - says: Each release attaches a zip of the Connect page to host elsewhere.
    proof: .github/workflows/release.yml
---

Przekaźnik Veloq pod `{{fact hosts.relay}}` to pomocnik, który przedstawia sobie nawzajem twój telefon i komputer. Widzi komunikaty konfiguracyjne i adresy obu końców, gdy się spotykają, potem usuwa się z drogi, a twoja biblioteka nigdy przez niego nie przechodzi. Jeśli wolisz nie używać go nawet do tego, możesz uruchomić własny.

## Co robi przekaźnik

Przekazuje komunikaty konfiguracyjne między dwoma urządzeniami i nic więcej. Przekaźnik nie niesie danych biblioteki. Jeśli po przedstawieniu oba urządzenia nie znajdą bezpośredniej drogi, połączenie się nie uda.

## Uruchomienie

Na komputerze, do którego sięgają oba urządzenia, uruchom:

```
veloq relay
```

Wypisze adres do podania telefonowi, zakończony ukośnikiem. `--listen` wybiera adres i port do nasłuchu, a bez niego przekaźnik zajmuje każdy adres sieciowy komputera na porcie 8787.

Żeby dotrzeć do przekaźnika przez TLS bez drugiego programu, podaj mu łańcuch certyfikatów i jego klucz, oba jako pliki PEM:

```
veloq relay --cert chain.pem --key key.pem
```

Wtedy serwuje `wss` na tym samym porcie i daje telefonowi adres `wss://` do wpisania, z nazwą, dla której jest certyfikat. Podanie jednego z dwóch bez drugiego jest odrzucane. Przekaźnik nie odnawia ani nie pobiera certyfikatów, więc po wymianie plików uruchom go ponownie.

Na telefonie otwórz **{{label remoteLink.title}}**, potem **{{label remoteLink.advancedTitle}}** i wpisz adres w **{{label remoteLink.relayLabel}}**. Telefon go sprawdza i mówi **{{label remoteLink.relayAnswered}}** albo **{{label remoteLink.relayNoAnswer}}** Puste pole wraca do przekaźnika Veloq. **{{label remoteLink.stunLabel}}** działa tak samo dla serwera STUN, jako `host:port`.

{{walk settings-linked-devices}}

Zaproszenie niesie ze sobą wybór przekaźnika dokonany na telefonie, więc oba końce spotykają się w tym samym miejscu. Komputer, który sam wskazuje przekaźnik przez `veloq pair --relay`, mówi o tym telefonowi w ten sam sposób.

## Serwowanie strony samemu

Strona Connect to zestaw plików statycznych i ty też możesz je serwować.

`veloq connect` serwuje stronę z twojego komputera i otwiera ją w przeglądarce. To strona, z którą zbudowano polecenie. Port zostaje {{fact connect.port}}, dopóki nie podasz innego, bo przeglądarka trzyma sparowanie dla każdego adresu, a zmieniony port zaczynałby za każdym razem niesparowany. Strona serwowana z twojego adresu to osobne połączenie, niezależne od tego, które zrobiłeś na `veloq.fit/connect`. Jeśli nie chcesz przy każdej wizycie ładować strony z cudzego hosta, wybierz tę kopię: zmienia się tylko wtedy, gdy zainstalujesz nową wersję polecenia.

Każde wydanie dołącza też stronę jako zip, żebyś mógł ją hostować na własnym serwerze. Workflow wydania poświadcza każdy plik, który dołącza, więc `gh attestation verify <file> --repo <owner>/<repo>` sprawdza pobrany plik. Kopia zbudowana przez `cargo install` z rejestru crate'ów nie jest poświadczona.

## Co zostaje przy serwerze pomocniczym Veloq

Dwie rzeczy nie przechodzą do twojego przekaźnika.

- **Wybudzenia.** Własny przekaźnik przedstawia urządzenia i nie ma drogi dla wybudzenia. Telefon rejestruje wybudzenie tylko na serwerze pomocniczym Veloq, który odpowiada na prośby o wybudzenie wyłącznie dla wymienionych przez siebie źródeł. Odpowiada na wybudzenia dla własnej strony i dla `veloq connect` na jego domyślnym porcie, pod `127.0.0.1` lub `localhost`. Strona z jakiegokolwiek innego źródła, w tym ta kopia na wybranym przez ciebie porcie, nie wybudzi zamkniętego Veloq i czyta tylko wtedy, gdy aplikacja jest otwarta na telefonie. [Co wysyła połączenie](../what-the-link-sends/) mówi, jak działają wybudzenia.
- **Strona przez https.** Strona załadowana bezpiecznym adresem może otwierać tylko bezpieczne gniazda, więc daj takiej stronie przekaźnik pod adresem `wss`, uruchamiając `veloq relay` z `--cert` i `--key` albo z serwerem pośredniczącym TLS przed nim.

Przekaźnik, który uruchamiasz, jest tak prywatny jak maszyna, na której działa, i może czytać komunikaty konfiguracyjne, które zawierają adresy obu końców. Biblioteki odczytać nie może, bo kanał jest zaszyfrowany między dwoma urządzeniami.
