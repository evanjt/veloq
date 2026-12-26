---
title: "Co działa bez intervals.icu"
description: "Co potrafi każdy sposób logowania i co wymaga konta intervals.icu."
sidebar:
  order: 3
translatedFrom: 062380e143bee7311faf881a1c2b60d69dbbc629
claims:
  - says: Each way of signing in is one of intervals.icu with OAuth, intervals.icu with an API key, a Garmin key, imported files alone, or the demo.
    proof: src/shared/app/source/index.ts#SOURCES
  - says: Only the intervals.icu sign-ins have pages of their own to send you to.
    proof: src/shared/app/source/index.ts#links
  - says: A push token is registered only with an OAuth sign-in, since the server proves the athlete with an OAuth token alone.
    proof: src/shared/app/source/index.ts#remotePush
  - says: The phone announces an activity that arrives without your action where a source delivers activities in the background, which is an intervals.icu push or a Garmin pull.
    proof: src/shared/app/source/index.ts#localNotify
  - says: An OAuth grant carries scopes, so writing needs a write scope it may lack.
    proof: src/shared/app/source/index.ts#scoped
  - says: A new recording stays on the device when no credential that can upload is held, when the grant has no write permission, or when you turned automatic upload off.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/recording_destination.rs#FfiKeptReason
  - says: Soreness, fatigue, stress, mood and motivation come from intervals.icu alone, and fitness, fatigue, form and eFTP come from intervals.icu alone, blank without it.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness_resolve.rs#PRECEDENCE
  - says: A library of imported files has no account, no credential and no connector.
    proof: src/shared/app/source/index.ts#files
---

Do używania Veloq nie potrzebujesz konta intervals.icu. Biblioteka jest na telefonie, a napełnić ją mogą klucz Garmina, pliki aktywności, nagrane przez ciebie aktywności i własny sklep zdrowia telefonu. Bez konta zmienia się to, co konto robiło za ciebie.

## Co potrafi każdy sposób wejścia

| | Otwiera własne strony | Powiadomienia push | Aktywności ogłaszane po przyjściu | Zapis wymaga zakresu |
|---|---|---|---|---|
| {{label settings.authOAuth}} | {{fact sources.oauth.sitePages}} | {{fact sources.oauth.remotePush}} | {{fact sources.oauth.localNotify}} | {{fact sources.oauth.scoped}} |
| {{label settings.authApiKey}} | {{fact sources.apiKey.sitePages}} | {{fact sources.apiKey.remotePush}} | {{fact sources.apiKey.localNotify}} | {{fact sources.apiKey.scoped}} |
| {{label settings.authGarmin}} | {{fact sources.garmin.sitePages}} | {{fact sources.garmin.remotePush}} | {{fact sources.garmin.localNotify}} | {{fact sources.garmin.scoped}} |
| {{label filesSource.authLabel}} | {{fact sources.files.sitePages}} | {{fact sources.files.remotePush}} | {{fact sources.files.localNotify}} | {{fact sources.files.scoped}} |
| {{label settings.authDemo}} | {{fact sources.demo.sitePages}} | {{fact sources.demo.remotePush}} | {{fact sources.demo.localNotify}} | {{fact sources.demo.scoped}} |

Tabela jest czytana z kodu podczas budowania tej strony.

Każde źródło, które masz, to wiersz na stronie konta. Sam klucz Garmina wygląda tak, a pozostałe sposoby wejścia czekają na dodanie:

{{gallery sources-list added-source}}

## Garmin i intervals.icu razem

Oba można połączyć naraz, od pierwszego ekranu przez **{{label login.startBoth}}** albo później z konektora Garmina. Klucz Garmina jest dodawany obok logowania do intervals.icu i nigdy go nie zastępuje. To, z którego źródła i w jakiej kolejności sprawdzana jest każda liczba, opisuje [która liczba wygrywa](../which-figure-wins/).

Gdy oba są połączone, alertem jest push z intervals.icu, a pobieranie z Garmina uzupełnia aktywności, które jeszcze nie dotarły. Pierwszy ekran wylicza, co przynosi każdy start.

## Co to znaczy

- **Strony.** Tylko dwa logowania do intervals.icu mają własną stronę, do której cię odeślą. Klucz Garmina, pliki i demo jej nie mają.
- **Push.** Powiadomienia push wymagają logowania OAuth, bo serwer potwierdza, kim jesteś, tylko tokenem OAuth. Klucz API nie może go zarejestrować.
- **Ogłaszane aktywności.** Tam, gdzie źródło dostarcza aktywności w tle, nową ogłasza sam telefon. To push z intervals.icu, który ma logowanie OAuth, a klucz API nie, albo pobieranie z Garmina. Nie potrzebuje tokena.
- **Zapis.** Logowanie OAuth niesie zakresy, więc wysłanie aktywności wymaga zakresu zapisu, którego mogłeś nie przyznać.

## Nagrywanie bez konta

Nagrana przez ciebie aktywność jest zapisywana na telefonie, czymkolwiek się zalogowałeś. Do intervals.icu trafia tylko wtedy, gdy jest poświadczenie, które może wysyłać, zgoda pozwala na zapis, a automatyczne wysyłanie jest włączone. W przeciwnym razie zostaje na urządzeniu. Jak ponawiane są wysyłki, opisuje [jak działa synchronizacja](../how-sync-works/).

## Liczby

Bez intervals.icu obciążenie, kondycja, zmęczenie, forma, tempo przyrostu i eFTP są puste. Zobacz [która liczba wygrywa](../which-figure-wins/). Pięć wartości z własnej oceny (bolesność, zmęczenie, stres, nastrój i motywacja) nie ma innego źródła, więc dzień nie pokazuje żadnej z nich. [Czyja to liczba](../../../fitness/whose-number-it-is/) wylicza, co biblioteka bez intervals.icu nadal pokazuje.

## Co zostaje bez zmian

Trasy i odcinki, mapa i wykresy są liczone na telefonie z aktywności w bibliotece, więc nie zależą od tego, skąd te aktywności przyszły.
