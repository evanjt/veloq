---
title: "Sposoby wejścia"
description: "Każdy sposób, żeby wprowadzić aktywności do Veloq, i co daje każdy z nich."
sidebar:
  order: 2
translatedFrom: fb7bf0d474c955f6b7dcf59472edf68f25cf8281
claims:
  - says: The first screen offers the demo, recording on the phone, intervals.icu, a Garmin key, starting without an account and, on a phone with one, the health store, and under "Other ways in" a restore, connecting both, importing from a computer, signing up and an API key.
    proof: src/features/auth/screens/LoginScreen.tsx
  - says: Setting up both signs in with intervals.icu first and then opens a sheet for the Garmin key, which can be skipped, and the key is added beside the intervals.icu sign-in.
    proof: src/features/auth/components/GarminSetupHost.tsx
  - says: Starting without an account opens a library filled from files, and wipes nothing already on the phone.
    proof: src/shared/app/AuthStore.ts#enterFilesMode
  - says: An API key is checked with intervals.icu before it is kept.
    proof: src/features/auth/hooks/useApiKeyLogin.ts
  - says: Signing in with intervals.icu asks for read access to activities, wellness, the calendar and settings, and asks for write access to activities when the first recording wants to upload.
    proof: src/features/auth/constants.ts
  - says: Signing in to an account over a library with the same identity adopts it, and signing out keeps the library on the phone.
    proof: src/features/auth/lib/accountChange.ts
  - says: Import takes FIT, GPX and TCX files, each also gzipped, and skips files already in the library.
    proof: modules/veloqrs/rust/veloq-import/src/walk.rs
  - says: Inside a folder or an archive, import opens zip, 7z and tar archives and gzip, bzip2, xz and Zstandard files, nested in each other, and knows each by its first bytes when its name is wrong.
    proof: modules/veloqrs/rust/veloq-import/src/walk.rs#READABLE
  - says: One pick takes files and archives together, and the picker, a file shared or opened into the app, and Connect all offer what the import reads from the same table.
    proof: src/shared/native/readable.ts
---

Pierwszy ekran zaczyna od **{{label login.tryDemo}}**, przykładowej biblioteki, która niczego nie zachowuje, a potem oferuje kilka drzwi. Wszystkie prowadzą w to samo miejsce, do biblioteki na twoim telefonie, a różnią się tym, co ją na bieżąco uzupełnia. Źródła możesz dodać później, więc pierwszy wybór to nie ślub.

## Starty

**{{label login.startRecord}}** otwiera pustą bibliotekę na ekranie nagrywania. Nie potrzebuje konta i trzyma każde nagranie na telefonie.

**{{label login.loginWithIntervals}}** to ten, w którym jest najwięcej. Nowe aktywności przychodzą same, razem z liczbami samopoczucia, zaplanowanym kalendarzem i własnymi liczbami intervals.icu. Veloq prosi o dostęp do odczytu twoich aktywności, samopoczucia, kalendarza i ustawień, a o dostęp do zapisu pyta ponownie dopiero wtedy, gdy pierwsze nagranie będzie chciało się wysłać. Wymiana kodu idzie przez `auth.veloq.fit`, mały przekaźnik, który trzyma sekret aplikacji i żadnych twoich danych. Potrzebuje sieci. Nie masz jeszcze konta? **{{label login.createAccount}}** otwiera stronę rejestracji intervals.icu.

**{{label login.startWithoutAccount}}** to ten, w którym nie trzeba się nigdzie rejestrować. Otwiera pustą bibliotekę i prowadzi do importu plików, żebyś mógł wprowadzić to, co już masz. Stąd na telefonie działa wszystko: odcinki, trasy, kondycja, kopie zapasowe i nagrywanie. Tracisz tylko automatyczne przychodzenie nowych aktywności, bo nic nie zasila biblioteki.

**{{label login.startGarmin}}** otwiera arkusz, który prowadzi do strony kluczy Garmina, a potem przyjmuje wklejony klucz. Nie potrzebuje konta intervals.icu: Garmin wysyła twoje aktywności i samopoczucie, a Veloq sprawdza nowe, gdy aplikacja się otwiera.

Pod każdym przyciskiem ekran wylicza, co dany start przynosi i kiedy alarmuje, więc wybierasz z kompromisem przed oczami. Veloq nie ma własnego konta: każde źródło możesz później dodać lub usunąć, a biblioteka zostaje.

Start ze sklepem zdrowia pokazuje się na telefonie, który go ma. Otwiera bibliotekę, a potem prosi o dostęp do tego sklepu.

## Garmin i intervals.icu razem

**{{label login.startBoth}}** loguje do intervals.icu, a potem otwiera arkusz klucza Garmina. Klucz jest dodawany obok logowania do intervals.icu i nigdy go nie zastępuje, więc alerty push i kalendarz intervals.icu zostają włączone. **{{label login.garminSheetSkip}}** zostawia Garmina na później, a konektor Garmina w Źródłach doda go, kiedy zechcesz.

| Dane | intervals.icu | Klucz Garmina | Oba |
| --- | --- | --- | --- |
| Aktywności | {{label login.compareKindActivities}} | {{label login.compareKindActivities}} | {{label login.compareKindActivities}} |
| Samopoczucie | {{label login.compareKindWellness}} | {{label login.compareKindWellness}} | {{label login.compareKindWellness}} |
| Kalendarz | {{label login.compareKindCalendar}} | brak | {{label login.compareKindCalendar}} |
| Alerty | {{label login.compareNotifyPush}} | {{label login.compareNotifyOnOpen}} | {{label login.compareNotifyPush}} |

## Wprowadzanie plików

Start bez konta ląduje w **{{label importCollection.title}}**, do którego dojdziesz też z Ustawień, w sekcji **{{label settings.groupKeeps}}**.

{{walk settings-import}}

Przyjmuje pliki FIT, GPX i TCX, każdy także spakowany gzipem, oraz ich archiwa, wszystko w jednym wyborze, albo cały folder. W folderze lub archiwum otwiera archiwa zip, 7z i tar oraz pliki gzip, bzip2, xz i Zstandard, nawet zagnieżdżone jedne w drugich, a gdy nazwa pliku kłamie, kieruje się tym, co plik zawiera. Pliki, które już są w bibliotece, są pomijane. Veloq czyta też eksporty całych kont. Plik udostępniony Veloq albo otwarty w nim z innej aplikacji idzie tą samą drogą, w jakimkolwiek archiwum by przyszedł.

## Z komputera

**{{label login.importFromComputer}}**, pod **{{label login.otherWays}}**, też zaczyna bez konta, ale otwiera **{{label remoteLink.title}}**: sposób, żeby połączyć przeglądarkę komputera z telefonem i przesłać aktywności. Strona o tym jest w [Connect](../../connect/).

{{walk settings-linked-devices}}

## Inne sposoby logowania

Pod **{{label login.otherWays}}** są przywracanie i klucz, obok **{{label login.startBoth}}**, importu z komputera i **{{label login.createAccount}}**:

{{walk sign-in-other-ways}}

- **{{label backup.restoreFromBackup}}** przywraca bibliotekę z kopii zapasowej Veloq. Zobacz [kopia zapasowa i prywatność](../../data/).
- **{{label login.useApiKey}}** loguje do intervals.icu kluczem skopiowanym z jego ustawień dla deweloperów. Veloq sprawdza go w intervals.icu, zanim go zachowa. To wejście na wypadek, gdy OAuth nie działa, z jednym kosztem: bez powiadomień push.

Telefon bez magazynu zdrowia nie dostaje startu z magazynu zdrowia. Dodaj Health Connect albo Apple Health później z **{{label settings.account}}**.

## Masz już bibliotekę?

Wylogowanie zostawia twoją bibliotekę na telefonie, a ponowne zalogowanie na to samo konto podejmuje ją tam, gdzie była.
