---
title: "Wznawianie nagrania"
description: "Jak często zapisywane jest nagranie w toku, co się dzieje, gdy telefon zamknie Veloq w trakcie jazdy, i jak aktywność wraca."
sidebar:
  order: 2
translatedFrom: 64fa1774c2f0085fe630be4ef1b66cce237b231b
claims:
  - says: A recording in progress is written to the phone on a timer, on each status change and each lap, and when the app leaves the screen.
    proof: src/features/recording/lib/recordingSession.ts#armBackups
  - says: Where a timer cannot run in the background, each location batch, or indoors each sensor notification, writes the backup instead.
    proof: src/features/recording/lib/backgroundLocation.ts
  - says: The interval between backups is a constant.
    proof: src/features/recording/lib/constants.ts#BACKUP_INTERVAL_MS
  - says: The offer to resume is a card on the record screen, made only there, and only to a signed-in athlete.
    proof: src/features/recording/lib/interruptedRecording.ts#promptInterruptedRecording
  - says: A backup of an activity the library already holds is deleted instead of offered.
    proof: src/features/recording/lib/interruptedRecording.ts#promptInterruptedRecording
  - says: Later leaves the backup and its notice in place, so the next visit offers the activity again.
    proof: src/features/recording/lib/interruptedRecording.ts#promptInterruptedRecording
  - says: A restored activity comes back paused, with the time since the last save credited as paused time.
    proof: src/features/recording/lib/restoreRecordingBackup.ts#restoreRecordingBackup
  - says: An activity that auto-pause paused stays auto-paused, and resumes when the rider sets off.
    proof: src/features/recording/lib/restoreRecordingBackup.ts#restoreRecordingBackup
  - says: A headless location batch keeps a recording activity recording.
    proof: src/features/recording/lib/restoreRecordingBackup.ts#restoreRecordingBackup
  - says: Android shows a notification on the Interrupted recordings channel, and the iPhone card says recording stopped once it goes stale.
    proof: src/features/recording/lib/recordingNotification.ts
  - says: The iPhone card goes stale after a fixed time without a refresh.
    proof: src/features/recording/lib/constants.ts#LIVE_ACTIVITY_STALE_MS
  - says: After a stop the iPhone card stays on the lock screen for a fixed time with the final figures.
    proof: src/features/recording/lib/constants.ts#LIVE_ACTIVITY_ENDED_DISMISS_MS
  - says: Signing out stops an activity and holds it for the athlete who recorded it, and it reopens only for that athlete.
    proof: src/features/recording/lib/holdRecordingOnSignOut.ts#holdRecordingOnSignOut
---

Telefon może zamknąć aplikację w każdej chwili: oszczędzanie baterii, rozmowa, brak pamięci. Veloq zapisuje nagranie na bieżąco, żeby aktywność nie przepadła, gdy to się stanie.

## Co jest zapisywane i kiedy

Gdy nagrywasz, Veloq zapisuje aktywność na telefonie:

- co {{fact recording.backupSeconds}} s,
- przy każdej zmianie stanu, czyli pauzie, wznowieniu albo zatrzymaniu,
- przy każdym okrążeniu,
- i gdy aplikacja znika z ekranu.

Timer zatrzymuje się razem z ekranem. Poza pierwszym planem każda partia pozycji z usługi lokalizacji zapisuje kopię, a w pomieszczeniu każdy odczyt czujnika. Zabicie aplikacji traci więc najwyżej jeden interwał aktywności, o ile zapisy dochodzą do skutku. Jeśli któryś się nie uda, ekran nagrywania o tym mówi, bo od tej chwili zabicie straciłoby wszystko od ostatniego zapisu, który się udał.

Interwał wynosi {{fact recording.backupSeconds}} s, bo iOS daje aplikacji krótki czas na dokończenie pracy po zniknięciu z ekranu.

{{diagram interrupted-ride-returns}}

## Jak aktywność jest oferowana z powrotem

Następnym razem, gdy otworzysz **ekran nagrywania**, i tylko tam, karta nad mapą pyta **{{label recording.resumePrevious}}** i mówi, kiedy aktywność się zaczęła i ile miała czasu w ruchu. To karta, a nie wyskakujące okno, więc ekranu można używać, gdy się zastanawiasz. Dostajesz do wyboru:

- **{{label recording.controls.resume}}**, które otwiera aktywność.
- **{{label recording.resumeLater}}**, które zamyka pytanie i zachowuje aktywność. Następne uruchomienie pyta znowu.
- **{{label recording.discard}}**, które usuwa kopię.

Veloq pyta tylko wtedy, gdy jesteś zalogowany i żadne inne nagranie nie trwa. Kopia aktywności, którą biblioteka już ma, co znaczy, że aktywność zdążyła się zapisać przed zamknięciem aplikacji, jest usuwana zamiast oferowana.

## W jakim stanie wraca

Aktywność wraca **wstrzymana**, a czas od jej ostatniego zapisu liczy się jako czas pauzy, więc przerwa nie jest dodawana do twojego czasu w ruchu. Dwa przypadki są inne:

- Aktywność, którą wstrzymała **automatyczna pauza**, zostaje automatycznie wstrzymana i wznawia się, gdy ruszasz, tak jak by to zrobiła.
- Gdy Android uruchamia Veloq ponownie tylko po to, żeby dostarczyć partię pozycji, aktywność, która nagrywała, nagrywa dalej. Ruszałeś się, a pozycje niosą własne czasy.

Naciśnięcie Resume kontynuuje tę samą aktywność, z tymi samymi okrążeniami, tymi samymi polami danych i trasą, po której jechałeś.

## Informowanie cię poza aplikacją

- **Android.** Jeśli system zabił proces, powiadomienie na kanale **{{label recording.interruptedNotice.channel}}** mówi **{{label recording.interruptedNotice.title}}**, a stuknięcie go wznawia.
- **iPhone.** Live Activity jest odświeżana co {{fact recording.liveActivityRefreshSeconds}} s, gdy Veloq żyje. Jeśli minie {{fact recording.liveActivityStaleSeconds}} s bez odświeżenia, karta zatrzymuje swój zegar. Przy aktywności GPS, której aktualizacje lokalizacji trzymają Veloq przy życiu, czyta **{{label recording.interruptedNotice.card}}**. Przy aktywności w pomieszczeniu Veloq może zostać zawieszony na zablokowanym telefonie podczas nagrywania, więc karta czyta **{{label recording.interruptedNotice.cardPaused}}** i mówi tylko, że jej aktualizacje się wstrzymały. Karta ćwiczenia siłowego nigdy nie mówi, że nagrywanie się zatrzymało, bo trzyma je silnik: zachowuje ćwiczenie i następną serię i gubi tylko odliczanie odpoczynku. Karta, która nic nie mówi, odesłałaby cię do aplikacji, która przez cały czas nagrywała, więc margines jest szeroki.
- Gdy zatrzymasz aktywność na iPhonie, karta zachowuje swoje końcowe liczby na ekranie blokady do {{fact recording.liveActivityEndedMinutes}} minut, czytając **{{label recording.endedCard}}**.

## Wylogowanie w trakcie jazdy

Aktywność należy do sportowca, który ją zaczął. Jeśli wylogujesz się w trakcie, Veloq ją zatrzymuje i trzyma dla tego sportowca. Jest oferowana ponownie dopiero po zalogowaniu się tego sportowca, nigdy innemu kontu.
