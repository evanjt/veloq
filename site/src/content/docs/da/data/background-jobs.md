---
title: Baggrundsjob
description: Hvad skærmen med baggrundsjob viser, hvad et jobs side viser, og hvad detaljerne for en kørsel siger om, hvordan den endte.
sidebar:
  order: 1
translatedFrom: 93e30a2f78e88a8b4adebefce3ec1ff0c6138069
claims:
  - says: The screen opens with a headline saying whether anything needs you and how many jobs run and wait, then lists what needs you, what runs, what waits and the recent runs that changed something.
    proof: src/features/settings/components/BackgroundJobsActivityBar.tsx#BackgroundJobsList
  - says: All jobs starts folded and lists every other job in groups, each with its last run or that it is not needed yet.
    proof: src/features/settings/components/BackgroundJobsActivityBar.tsx#BackgroundJobsList
  - says: A job's page shows its progress, what limits it, its errors grouped by reason and its last runs, and opens from the job's row.
    proof: src/features/settings/components/BackgroundJobPage.tsx#BackgroundJobPage
  - says: A job's page has a Source section that names the service the job gets its data from, or says it works on the phone and asks no service, and says when the weather intervals.icu holds comes with the job's data.
    proof: src/features/settings/components/BackgroundJobPage.tsx#Source
  - says: The limits section shows the share of the day's requests used, a hold, and the job it waits behind.
    proof: src/features/settings/components/BackgroundJobPage.tsx#Limits
  - says: Each error reason on a job's page opens the activities that failed for it.
    proof: src/features/settings/components/BackgroundJobPage.tsx#BackgroundJobErrors
  - says: An activity a download failed on can be left alone from its row, and the ones left alone are counted at the foot of the errors, where each can be asked for again.
    proof: src/features/settings/components/JobErrorActivities.tsx#JobLeftAloneActivities
  - says: Each run in the last runs opens a detail page for that run.
    proof: src/features/settings/components/BackgroundJobPage.tsx#RunRow
  - says: The backup reads running while it writes or sends a copy, waits while a destination is still owed one, and needs you only for a failure the Backup & restore screen names too.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/job_registry.rs
  - says: A destination that refuses the sign-in, is full or cannot be reached needs you at once, and one that did not answer only after three days.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/backup_destinations.rs
  - says: A waiting backup row says how many copies are still to send, and a failed one names each destination it could not reach.
    proof: src/features/settings/components/BackgroundJobsActivityBar.tsx#JobRowView
  - says: The backup's page lists each destination as sent with its time or owed since a date, and Send again retries the copies owed.
    proof: src/features/settings/components/BackgroundJobPage.tsx#BackupDestinations
  - says: A run's detail shows why it ended, when it started and finished, how long it took, the counts of what it did in the job's own units, what it touched by name, and a row to the job's page.
    proof: src/features/settings/components/JobRunDetail.tsx
  - says: A run lists what it touched in groups, each with its true count, the first fifty and a row for the rest, and each row opens the section change, route, activity or recording it names.
    proof: src/features/settings/components/JobRunGroups.tsx#RunRow
  - says: A run's sections and routes are the changes written under its key, so a change made outside the run in the same second is not one of them.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/history/pooled.rs#run_changes
  - says: A run's failures are its own failed items, and stay after a later run gets them through.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/job_runs/items.rs#run_failures
  - says: A job's page loads its older runs a page at a time.
    proof: src/features/settings/components/BackgroundJobPage.tsx#BackgroundJobPage
  - says: A run ends because it finished, the day's share was used up, the server asked it to wait, the connection was lost, it was stopped, the app closed, some items were out of reach, or it failed with a reason.
    proof: src/features/settings/lib/runEnd.ts
  - says: A run's detail says how many items it left for a later run, or that it left none.
    proof: src/features/settings/lib/runEnd.ts#runLeftLine
  - says: A rebuild whose counts wait on elevation says so in place of its counts.
    proof: src/features/settings/components/JobRunDetail.tsx
  - says: A run recorded before the end was kept says the end was not recorded.
    proof: src/features/settings/lib/runEnd.ts#runEndLine
  - says: Working out activity figures works out each activity's best efforts, zone times, curve figures and map line from what is stored, and counts the activities still missing any of them.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/activity_figures.rs#owed_count
  - says: While the library copy is owed or running, the sync, section finding, the downloads and the figures wait on it by name, and the copy cannot be stopped.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/job_registry.rs#copy_holds
  - says: The library check's page says when the last check ran and what it found, with the rebuilt indexes and SQLite's report lines behind Technical details.
    proof: src/features/settings/components/BackgroundJobPage.tsx#LibraryCheckSummary
  - says: The full log opens from the last row of the screen and lists every run with the changes it made, every change no run made, the alerts for new activities, the Garmin checks, the rebuilds, the updates, the restores and the clears of derived data, newest first, by day.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/full_log.rs#library_log
  - says: The full log narrows to sections, routes, activities, downloads, backups or problems, and hides what changed nothing until its switch is on.
    proof: src/features/settings/components/LibraryLog.tsx#LibraryLog
  - says: A job's page opens the full log on that job's runs alone.
    proof: src/features/settings/components/BackgroundJobPage.tsx#BackgroundJobPage
  - says: The full log says when it begins, and a restored backup starts it again.
    proof: src/features/settings/components/LibraryLog.tsx#LibraryLog
  - says: The original files job says why it downloads and says a wait once, under the title, with the share it spent shown under Limits.
    proof: src/features/settings/components/BackgroundJobPage.tsx#pageWaitLine
---

Du behøver sjældent at gøre noget. Veloq udfører noget arbejde uden at blive bedt om det: den henter nye aktiviteter, downloader de målinger, de mangler, finder dine strækninger og skriver backups. Skærmen med baggrundsjob siger, om noget af det har brug for dig, og derefter hvad der kører, og hvad der venter.

## Åbn skærmen

Baggrundsjob-mærket sidder i titellinjen på Hjem, Fitness, Indsigt, Kort og Indstillinger. Tryk på det, så åbner bjælken, der vokser ud af det, skærmen.

## Overskriften

Skærmen åbner med én linje. **{{label backgroundJobs.headlineNothing}}** betyder, at intet job venter på dig. Ellers står der for eksempel "1 job har brug for dig". Under den tæller en anden linje, hvad der kører, og hvad der venter, som "2 kører, 3 venter".

{{walk background-jobs}}

## Hvad hver blok beder dig om

- **{{label backgroundJobs.needsYou}}**: et job, der stoppede tidligt, et, der er holdt tilbage, fordi en Garmin-nøgle blev afvist, eller det automatiske Garmin-bytte, efter det har slået sig selv fra. Åbn det og brug den kontrol, det tilbyder. Intet andet på skærmen beder dig handle.
- **{{label backgroundJobs.runningNow}}**: job, der arbejder nu, med en bjælke og et tal. De har ikke brug for noget fra dig.
- **{{label backgroundJobs.waitingBlock}}**: job med arbejde til gode, der starter igen af sig selv, når dagens anmodningsandel nulstilles, når du er online igen, eller når et andet job er færdigt. Hver række siger, hvad den venter på.
- **{{label backgroundJobs.recent}}**: de seneste tre kørsler, der tilføjede, ændrede eller fjernede noget. Et tryk på en åbner den kørsel.

Et job vises i kun én blok. Et job, du har sat på pause, står som **{{label backgroundJobs.row.paused}}** og ligger under Alle job, til du genoptager det.

## Alle job

**{{label backgroundJobs.allJobs}}** starter foldet sammen. Åbn den for hvert andet job, i grupperne **{{label backgroundJobs.group.syncAndDownloads}}**, **{{label backgroundJobs.group.sectionsAndRoutes}}**, **{{label backgroundJobs.group.libraryUpkeep}}**, **{{label backgroundJobs.group.maps}}** og **{{label backgroundJobs.group.backupsAndExports}}**. Hver række siger, hvornår jobbet sidst kørte, eller "{{label backgroundJobs.notNeededYet}}", når det ikke har haft noget at gøre. Mange job hviler for evigt. Et job til en funktion, du ikke bruger, kører aldrig.

## Efter en opdatering eller en gendannelse

To job i **{{label backgroundJobs.group.libraryUpkeep}}** har kun arbejde, når en opdatering eller en gendannelse efterlader noget. Resten af tiden hviler de.

| Job | Hvad det gør |
| --- | --- |
| **{{label backgroundJobs.jobTitle.activityFigures}}** | Regner bedste indsatser, zonetider, kurvetal og kortlinje ud for aktiviteter, der blev gemt, før Veloq gemte dem, ud fra det, der allerede ligger på din telefon. Dens bjælke tæller aktiviteter. **{{label backgroundJobs.controls.runNow}}** starter det med det samme. |
| **{{label backgroundJobs.jobTitle.libraryCopy}}** | Henter resten af dit bibliotek over efter en genopbygning. Synkroniseringen, strækningssøgningen og downloads venter på det, og deres rækker nævner det. Det kan ikke stoppes, ellers ville de hente igen det, det er ved at bringe over. |

## Et jobs side

Et tryk på en række åbner det jobs side. Den siger, hvad jobbet er til, og viser derefter:

- **{{label backgroundJobs.page.source.intervalsIcu}}**: afsnittet Kilde navngiver den tjeneste, jobbet får sine data fra: intervals.icu, Garmin, kortfliseserveren eller de steder, du valgte til backups. Et job, der ikke spørger nogen tjeneste, læser "{{label backgroundJobs.page.source.thisDevice}}". Synkroniseringen, download af målinger og højde og genhentningen læser også "{{label backgroundJobs.page.source.weather}}". Vejret kommer inde i de aktivitetsdata, intervals.icu allerede sender. Intet job slår det op.
- **{{label backgroundJobs.page.progress}}**: hvor mange aktiviteter der er færdige af det samlede antal, og mens det kører, tempoet og tiden tilbage.
- **{{label backgroundJobs.page.limits}}**: den andel af dagens anmodninger til intervals.icu, jobbet har brugt, og hvornår den nulstilles, en pause, når serveren eller anmodningsgrænsen har stoppet det, og det job, det venter bag.
- **{{label backgroundJobs.errors.title}}**: hvad der gik galt, grupperet efter årsag med et tal. Et tryk på en årsag åbner de aktiviteter, der fejlede af den grund.
- **{{label backgroundJobs.page.runs}}**: de seneste kørsler, hver med hvornår den kørte, hvad den gjorde, hvordan den endte og hvor lang tid den tog. **{{label backgroundJobs.page.olderRuns}}** henter dem før dem.

En ventetid siges én gang, under titlen, som "Dagens downloads er brugt op af andre aktivitetsdata, genoptages 11:18". **{{label backgroundJobs.page.limits}}** beholder den brugte andel og hvornår den nulstilles, og en kontrol, der ikke kan bruges, giver sin egen grund.

**{{label backgroundJobs.jobTitle.originalFiles}}** siger, hvorfor den findes: fra version 0.5 gemmer Veloq originalfilen til hver aktivitet på din telefon, så dit bibliotek er dit at tage backup af. Filerne kommer et par stykker ad gangen i baggrunden, og intet andet venter på dem.

### At lade en fejlet aktivitet være

Nogle aktiviteter bliver aldrig hentet: serveren afviser dem hver gang, eller filen kan ikke læses. Ved download af spor, målinger, højde og originalfiler har hver aktivitet i en fejlliste **{{label backgroundJobs.errors.leaveAlone}}**. Jobbet holder så op med at bede om den og holder op med at tælle den som en fejl, og **{{label backgroundJobs.controls.retryFailed}}** udelader den. Intet slettes.

De aktiviteter, der er ladet i fred, tælles nederst blandt fejlene. Et tryk på den linje viser dem, hver med **{{label backgroundJobs.errors.askAgain}}**, som sætter den tilbage blandt fejlene. En ny version af aktiviteten på intervals.icu sætter den tilbage af sig selv.

Garmin-hentningen tilbyder Pause og Annullér kørsel, mens den kører. En pause varer, til du genoptager, og Genoptag fortsætter fra den måned, hentningen nåede. Annullér kørsel afslutter gennemløbet og holder intet tilbage. Når Garmin afviser nøglen, tilbyder siden et link til Garmin-siden, hvor nøglen udskiftes.

**{{label backgroundJobs.jobTitle.garminSwap}}** har kun en række under **{{label backgroundJobs.group.syncAndDownloads}}**, mens Garmin-opdateringen er valgt under eksperimentelle funktioner. **{{label backgroundJobs.controls.pause}}** og **{{label backgroundJobs.controls.resume}}** slår det automatiske bytte fra og til, den samme kontakt som på Garmin-siden, og **{{label backgroundJobs.controls.runNow}}** gennemgår de seneste 48 timers Garmin-importer med det samme. Når Garmin eller intervals.icu afviser et bytte, slår kontakten sig selv fra, rækken flytter til **{{label backgroundJobs.needsYou}}**, og dens side siger hvorfor. Genoptag slår det til igen.

Hvad hver kontrol gør:

- **{{label backgroundJobs.controls.pause}}** stopper jobbet i at bede om mere, til du genoptager det.
- **{{label backgroundJobs.controls.resume}}** fortsætter, hvor det stoppede.
- **{{label backgroundJobs.controls.runNow}}** starter jobbet nu i stedet for at vente på sin tur. Den tilbydes også efter en annullering, på genopbygningen, offlinekortet og optagelsesuploads.
- **{{label backgroundJobs.controls.cancelRun}}** afslutter kørslen ved dens næste sikre punkt. Hvad en annullering koster, afhænger af jobbet. En annulleret strækningssøgning kasserer sit arbejde indtil videre, en annulleret backup kasserer den fil, der var ved at blive skrevet, en annulleret genopbygning venter, til du trykker på **{{label backgroundJobs.controls.runNow}}**, eller til næste start, og en annulleret import beholder det, der allerede er gemt.
- **{{label backgroundJobs.controls.slowerPace}}** sætter en opgraderings indhentning tilbage til det langsommere tempo, der holder sig inden for den daglige kvote.
- **{{label backgroundJobs.controls.retryFailed}}** beder igen om de aktiviteter, jobbet gav op på.
- **{{label backgroundJobs.controls.downloadMoreToday}}** lader originalfilsjobbet bruge det, der er tilbage af dagens anmodninger, ud over dens sædvanlige daglige mængde, og starter en runde med det samme. Linjen under den siger, hvor mange flere den bruger. Når der ikke er plads i dag, er den nedtonet med det tidspunkt, dagen nulstilles. Den står på originalfilssiden og under Indhentning i Backup & gendannelse.

En kontrol, der ikke kan bruges, siger hvorfor: jobbet venter bag et andet, ruteafstemning er slået fra, der er intet at gøre, du er offline eller logget ud, eller en pause varer til et tidspunkt, den nævner.

{{walk background-job-page}}

## Backuppen

Backupjobbet kører, mens Veloq skriver backupfilen på din telefon, og mens den sender en kopi til hver destination. At skrive filen er ikke slutningen. En destination, der ikke har taget imod sin kopi, forhindrer jobbet i at stå som færdigt:

- Mens en kopi stadig står til gode, venter jobbet, og næste synkronisering, start eller genforbindelse sender den igen. Offline venter det på forbindelsen.
- En destination, der afviser loginnet, er fuld eller ikke kan nås på sin mappe eller sti, har brug for dig med det samme. Jobbet flytter til blokken med det, der har brug for dig, og nævner den destination.
- En destination, der ikke svarede, har først brug for dig, når den har fejlet i tre dage, så en nat offline er aldrig rød. Skærmen Backup & gendannelse giver det samme svar.

På backuppens egen side viser **{{label backgroundJobs.page.destinations}}** hver destination. En, der tog sin kopi, står som sendt med tidspunktet. En, der mangler en kopi, står som skyldt siden en dato, med **{{label backgroundJobs.page.sendAgain}}**, som prøver de skyldte kopier igen. **{{label backgroundJobs.page.backupSettings}}** åbner backupindstillingerne, hvor du vælger destinationer.

Annullér kørsel stopper også afsendelsen, når den destination, der er i gang, er færdig. De destinationer, den ikke nåede, mangler stadig deres kopi.

## Detaljerne for en kørsel

Et tryk på en kørsel åbner dens detaljer:

- **{{label backgroundJobs.run.why}}**: årsagen til, at kørslen endte, og hvad den efterlod til en senere kørsel, eller at den intet efterlod.
- **{{label backgroundJobs.run.when}}**: hvornår den startede og sluttede, og hvor lang tid den tog.
- **{{label backgroundJobs.run.counts}}**: hvad den tog fat på, tilføjede, ændrede, udfasede og fejlede, hver i den enhed, jobbet tæller i, som aktiviteter, strækninger, felter eller filer. Et tal, jobbet ikke måler, vises ikke. En genopbygning, hvis tal venter på højde, viser **{{label backgroundJobs.run.countsOwed}}** i stedet for dem, til downloaden er færdig.

- **{{label backgroundJobs.run.size}}**: for et job, der kører i dele, den **{{label backgroundJobs.run.partLabel}}**, det tog (en backups post, aktiviteter eller velvære, et offlinekorts grund eller terræn) og **{{label backgroundJobs.run.bytes}}**, i decimale enheder. Kørslens række på jobbets side viser de samme to på én linje. En kørsel fra før Veloq gemte dem viser ingen af dem.
- **{{label backgroundJobs.run.phases}}**: for en kørsel, der tidsatte sine trin, hvert trin i den rækkefølge, det kørte, med den tid det tog. Et trin under et sekund siger det.

En synkronisering navngiver de aktiviteter, den tilføjede og ændrede, tæller dem, der forlod intervals.icu, som udfasede, og efterlader en kørsel, selv når den kun fjernede. De fjernede aktiviteter er navngivet i aktivitetens egen historik.
Under tallene navngiver kørslen, hvad den rørte ved, én gruppe for hver slags ting og hvad den gjorde ved den. **{{label backgroundJobs.run.groups.trigger}}** navngiver de aktiviteter, der vækkede den. De strækninger og ruter, den dannede, tegnede om, slog sammen eller opløste, kommer fra deres egne historikker, så en strækning, du tegnede om i hånden i samme sekund, forbliver din og er ikke opført som kørslens. Hver gruppe giver sit fulde antal og sine første 50, og **{{label backgroundJobs.run.showMore}}** henter resten.

Et tryk på en strækning åbner netop den ændring i strækningens historik, hvilket også virker for en strækning, der er væk. En rute, en aktivitet og en optagelse åbner deres egne sider. En aktivitet, der siden er fjernet, står ved navn og åbner intet.

En imports fejl nævner filens egen årsag: ikke en aktivitet, en rute, ændret siden skanningen, udeladt, kunne ikke afkodes, krypteret, for stor eller et ikke understøttet format. En kørsel, der rørte en import, åbner den imports poster.

Det, der fejlede, er kørslens egen liste: hvert element med den årsag, det fejlede, stadig dér efter en senere kørsel får det igennem. En kørsel fra før Veloq gemte, hvad hver kørsel rørte ved, siger "{{label backgroundJobs.run.notListed}}" og viser i stedet **{{label backgroundJobs.errors.title}}**, der stadig stod fra dens tid.

**{{label backgroundJobs.run.openJob}}** fører dig til jobbets side, hvor dets kontroller er.

{{walk background-job-run}}

En kørsel ender på en af disse måder:

- {{label backgroundJobs.run.end.finished}}.
- {{label backgroundJobs.run.end.dayShareSpent}}.
- {{label backgroundJobs.run.end.serverWait}}.
- {{label backgroundJobs.run.end.offline}}.
- {{label backgroundJobs.run.end.stopped}}.
- {{label backgroundJobs.run.end.appClosed}}.
- {{label backgroundJobs.run.end.outOfReach}}.
- {{label backgroundJobs.run.end.storageFull}}, for et offlinekort.
- Den fejlede, med årsagen nævnt.

En kørsel, der blev registreret, før Veloq gemte slutningen af hver kørsel, siger "{{label backgroundJobs.run.end.unknown}}".

## Hvad bibliotekstjekket fandt

Bibliotekstjekkets side åbner med en sætning om det seneste tjek: hvornår det kørte, og om det intet fandt galt, genopbyggede et indeks, fandt rækker, der bryder bibliotekets regler, fandt skade, eller ikke kunne køre og prøver igen. De indeks, det genopbyggede, og de linjer, SQLite rapporterede, ligger bag **Tekniske detaljer**.

En genopbygning af biblioteket, der ikke kunne beholde nogle aktiviteter, har en række på den side. Tryk på den for at se, hvad der gik tabt, hver efter dag, sport og kilde.

## Den fulde log

**{{label backgroundJobs.log.open}}**, den sidste række på skærmen, åbner alt, hvad Veloq har lavet, de nyeste først og grupperet efter dag. En kørsel og de strækninger, ruter og aktiviteter, den ændrede, er én post. En ændring, ingen kørsel lavede, står for sig: en strækning, du omdøbte, en aktivitet, din kilde tog væk. Alarmerne for nye aktiviteter, Garmin-tjekkene, en genopbygget biblioteksfil, en appopdatering, en gendannet backup og en rydning af afledte data får hver en linje.

Brikkerne øverst indsnævrer til **{{label backgroundJobs.log.filter.sections}}**, **{{label backgroundJobs.log.filter.routes}}**, **{{label backgroundJobs.log.filter.activities}}**, **{{label backgroundJobs.log.filter.downloads}}**, **{{label backgroundJobs.log.filter.backups}}** eller **{{label backgroundJobs.log.filter.problems}}**. Kørsler, der intet ændrede, og småtingene holder sig af vejen, til du slår **{{label backgroundJobs.log.showQuiet}}** til. **{{label backgroundJobs.log.showOlder}}** henter posterne før de viste.

Et tryk på en post åbner det, den handler om: en kørsel åbner sine detaljer, og en strækning, rute eller aktivitet åbner sin egen side. En, biblioteket ikke længere har, er ren tekst og åbner intet.

En jobside slutter med **{{label backgroundJobs.log.openJob}}**, som åbner loggen kun for det jobs kørsler.

Bunden siger, hvornår loggen begynder. Loggen hører til biblioteket på denne telefon, og ingen backup bærer den, så en gendannet backup starter den forfra. At logge ud tømmer den.
