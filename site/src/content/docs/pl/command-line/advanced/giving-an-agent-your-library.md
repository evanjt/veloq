---
title: "Oddanie agentowi twojej biblioteki"
description: "Co veloq agent udostępnia agentowi AI, osiem odczytów, które oferuje, i dokąd trafia to, co agent przeczyta."
sidebar:
  order: 3
translatedFrom: 5c7a57acb6385ccb9301561f52df9b4e1f7e81f9
claims:
  - says: veloq agent is a Model Context Protocol server on standard input and output, and it only reads.
    proof: modules/veloqrs/rust/veloq-cli/src/agent.rs
  - says: The server speaks the protocol version 2024-11-05.
    proof: modules/veloqrs/rust/veloq-link-client/src/mcp.rs
  - says: The server offers eight tools, library, activities, activity, activity_detail, this_week, daily_load, wellness and best_efforts.
    proof: modules/veloqrs/rust/veloq-link-client/src/tools.rs
  - says: The activities tool returns at most twenty activities.
    proof: modules/veloqrs/rust/veloq-link-client/src/tools.rs#MAX_ACTIVITIES
  - says: The daily_load tool takes 1 to 365 days.
    proof: modules/veloqrs/rust/veloq-link-client/src/tools.rs
  - says: The agent asks the phone to let it read alone, and it refuses to serve a pairing that holds more.
    proof: modules/veloqrs/rust/veloq-cli/src/link.rs#load_agent
  - says: The agent names itself to the phone as veloq agent on this computer.
    proof: modules/veloqrs/rust/veloq-cli/src/link.rs#AGENT_PRODUCT
  - says: The agent keeps its pairing in agent-pairing.json, beside the command's pairing.
    proof: modules/veloqrs/rust/veloq-cli/src/link.rs#agent_path
---

`veloq agent` udostępnia twoją bibliotekę agentowi AI jako serwer Model Context Protocol. Agent uruchamia go jako podproces i rozmawia z nim przez standardowe wejście i wyjście. Serwer na każdą odpowiedź pyta twój telefon i tylko czyta.

Najpierw sparuj agenta poleceniem `veloq agent --pair`. Pokaże kod QR, tak jak `veloq pair`, i poprosi telefon o samo czytanie. Sparowanie agenta jest osobne od sparowania polecenia, więc telefon wyświetla je oddzielnie. Serwer używa tego sparowania, a telefon musi być otwarty, żeby odpowiedzieć.

## Co oferuje

| Narzędzie | Co zwraca |
|---|---|
| `library` | Co zawiera biblioteka |
| `activities` | Listę, najwyżej {{fact agent.activities}} aktywności |
| `activity` | Jedną aktywność |
| `activity_detail` | Szczegóły jednej aktywności |
| `this_week` | Liczby z tego tygodnia |
| `daily_load` | Obciążenie każdego dnia, z 1 do 365 dni |
| `wellness` | Wartości samopoczucia |
| `best_efforts` | Najlepsze wysiłki |

Serwer mówi protokołem w wersji 2024-11-05. Nie ma żadnego narzędzia, które zmienia bibliotekę, więc agent nie może przez niego edytować, importować ani usuwać.

## Co go ogranicza

Ogranicza go telefon. Daje agentowi samo czytanie, więc odrzuca każdy zapis, który przychodzi z sparowania agenta. Serwer odmawia też uruchomienia na sparowaniu, które daje coś więcej niż czytanie.

Agent, który może uruchamiać polecenia, może uruchomić `veloq` z innym sparowaniem trzymanym na tym samym komputerze. Telefon widzi takie żądania jako przychodzące z tamtego sparowania, a nie od agenta. Daj agentowi powłokę tylko na komputerze, na którym każde trzymane tam sparowanie jest takie, którego mu zaufasz.

## Dokąd trafiają odpowiedzi

Cokolwiek agent przeczyta, trafia tam, dokąd ten agent to wyśle. Jeśli agent działa w usłudze, to, co czyta z twojej biblioteki, jest wysyłane do tej usługi. Telefon nie widzi, co się dzieje z odpowiedzią po tym, jak wyjdzie. Łącz agenta z tą świadomością i usuń połączenie w **{{label remoteLink.title}}**, gdy skończysz.

Telefon wyświetla agenta jako veloq agent on this computer, osobno od polecenia. W **{{label remoteLink.title}}** możesz usunąć tylko jego.
