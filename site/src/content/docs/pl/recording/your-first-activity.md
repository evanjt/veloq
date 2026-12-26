---
title: "Twoja pierwsza aktywność"
description: "Start nagrywania z kanału, co pokazuje ekran w ruchu i co się z nim dzieje po zatrzymaniu."
sidebar:
  order: 2
translatedFrom: db2aa52b9a44cf4f142a78c7a21fb8b399514271
claims:
  - says: The record button is on the feed and is not shown while a recording is under way.
    proof: src/features/recording/components/RecordFAB.tsx#RecordFAB
  - says: Sports are offered in three modes, with GPS, indoors with no GPS, and logged by hand.
    proof: src/features/recording/lib/recordingModes.ts
  - says: A library signed in to intervals.icu, with a Garmin connection, with files only or in the demo can record, and only an intervals.icu library with write access uploads.
    proof: src/features/recording/hooks/useCanRecord.ts#useCanRecord
  - says: The review fills in a name from the time of day and the sport, and asks for a type and notes.
    proof: src/features/recording/hooks/useActivityNameGeneration.ts
  - says: The first save that could upload asks whether to upload recordings to intervals.icu, and the answer sets Auto-upload.
    proof: src/features/recording/lib/saveReviewedRecording.ts
  - says: A recording is saved on the phone first and uploaded after, and intervals.icu is the only place it is uploaded to.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/recording_destination.rs
  - says: The phone's copy of an uploaded recording is removed once the upload is confirmed, and the activity stays in the library as the synced one.
    proof: modules/veloqrs/rust/veloqrs/src/net/upload_recording/owed.rs
  - says: A recording is backed up on the phone while it runs, and an interrupted one is offered back on the record screen.
    proof: src/features/recording/lib/interruptedRecording.ts
---

Do nagrywania nie potrzebujesz zegarka ani czujnika. GPS telefonu wystarczy na spacer, bieg albo przejażdżkę rowerem, a ten sam ekran zapisuje sesję w pomieszczeniu albo partię tenisa.

## Start

Stuknij okrągły przycisk na karcie **{{label navigation.feed}}**. Otwiera **{{label recording.startActivity}}**.

{{walk feed-record}}

Wybierz sport z chipów. Ostatnie kilka, których użyłeś, są pierwsze, a **{{label recording.moreSports}}** pokazuje pełną listę. Sport należy do jednego z trzech trybów:

- **Z GPS** (dystans, prędkość i mapa).
- **W pomieszczeniu** (trenażer, bieżnia, basen): GPS niepotrzebny, a liczby pochodzą z czujników, jeśli je masz.
- **Zapisywany ręcznie**: przycisk startu otwiera formularz zamiast zegara. Wpisana długość kończy się w chwili, gdy stukniesz **{{label recording.continue}}**, więc aktywność zaczyna się tyle wcześniej.

Potem stuknij przycisk startu, który nazywa sport, który uruchamia.

Jeśli nie jesteś nigdzie zalogowany, ekran nagrywania najpierw prosi o zalogowanie. Biblioteka z logowaniem do Garmina, same pliki albo demo też mogą nagrywać. Te zachowują aktywność na telefonie, bo Veloq nie ma dokąd jej wysłać.

## W ruchu

Ekran pokazuje zegar i liczby dla sportu oraz mapę dla aktywności z GPS. Dopóki nie wybierzesz inaczej, liczby to te, które mogą wypełnić twoje sparowane czujniki i samo nagrywanie: prędkość albo tempo, dystans, czas ruchu i podjazd, z tętnem, mocą i kadencją dodanymi, gdy dostarcza je czujnik. Naciśnij i przytrzymaj liczbę, żeby zmienić, które się pokazują. Zmiana zrobiona w aktywności kolarskiej zostaje przy kolarstwie, a biegi trzymają własne. Pauza, okrążenie i zakończ są na tym samym ekranie, a blokada chroni przed tym, żeby kieszeń nie zakończyła sesji. Zablokuj telefon albo przełącz się do innej aplikacji, a nagrywanie trwa dalej. Stuknij **{{label recording.returnToRecording}}** na dowolnym ekranie, żeby do niego wrócić.

[GPS i automatyczna pauza](../advanced/gps-and-auto-pause/) mówią, jak filtrowana jest pozycja i kiedy postój staje się pauzą.

## Gdy się zatrzymasz

**{{label recording.reviewActivity}}** wypełnia nazwę z pory dnia i sportu. Nadaj jej typ i notatki. Jeśli zatrzymałeś się późno na śladzie GPS, stuknij **{{label recording.trim}}** na mapie, żeby przyciąć końce. Potem zapisz, wznów albo odrzuć.

Veloq najpierw zapisuje na telefonie. Za pierwszym razem, gdy zapis można by wysłać, pyta **{{label recording.autoUploadQuestionTitle}}**. **{{label recording.autoUploadQuestionUpload}}** włącza automatyczne wysyłanie, a **{{label recording.autoUploadQuestionKeep}}** zostawia twoje nagrania na telefonie, dopóki sam jednego nie wyślesz.

Gdy intervals.icu potwierdzi wysłanie, Veloq odczytuje aktywność z powrotem i usuwa własne nagranie. Zostaje zsynchronizowana aktywność w twojej bibliotece, nie druga kopia.

## Jeśli zostanie przerwane

Nagranie jest kopiowane w trakcie działania. Jeśli telefon się zrestartuje albo system zamknie Veloq, otwórz ekran nagrywania, a zaoferuje wznowienie. Zobacz [wznawianie nagrania](../advanced/resuming-a-recording/).
