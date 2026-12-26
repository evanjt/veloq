---
title: Achtergrondtaken
description: Wat het scherm met achtergrondtaken opsomt, wat de pagina van een taak toont en wat het detail van een run zegt over hoe hij eindigde.
sidebar:
  order: 1
translatedFrom: 74995a1e2a97578cd9dec44f3a4785edb55cb44f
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
    proof: modules/veloqrs/rust/veloqrs/src/persistence/job_runs.rs#run_failures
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
  - says: The original files job says why it downloads and says a wait once, under the title, with the share it spent shown under Limits.
    proof: src/features/settings/components/BackgroundJobPage.tsx#pageWaitLine
---

Veloq doet wat werk zonder dat erom gevraagd wordt: het haalt nieuwe activiteiten op, downloadt de metingen die ze missen, vindt je secties en schrijft back-ups. Het scherm met achtergrondtaken somt dat werk op en zegt wat elke taak doet.

## De lijst

Het teken voor achtergrondtaken staat in de titelbalk van Start, Fitness, Inzichten, Kaart en Instellingen. Tik erop en de balk die eruit groeit opent het scherm.

Het opent met één regel. **{{label backgroundJobs.headlineNothing}}** betekent dat geen taak op je wacht. Anders staat er bijvoorbeeld "1 taak heeft je nodig". Eronder telt een tweede regel wat loopt en wat wacht, zoals "2 lopend, 3 wachtend".

{{walk background-jobs}}

Daarna volgen blokken, en een taak staat in één blok tegelijk:

- **{{label backgroundJobs.needsYou}}**: een taak die vroeg stopte, of een taak die vastzit door een geweigerde Garmin-sleutel. Open hem en gebruik de knop die hij biedt. Niets anders op het scherm vraagt iets van je.
- **{{label backgroundJobs.runningNow}}**: taken die nu werken, met een balk en een telling. Ze hebben niets van je nodig.
- **{{label backgroundJobs.waitingBlock}}**: taken met werk dat nog openstaat en die vanzelf verdergaan wanneer het dagdeel aan verzoeken is hersteld, je weer online bent of een andere taak klaar is. Elke rij zegt waarop hij wacht.
- **{{label backgroundJobs.recent}}**: de laatste drie runs die iets toevoegden, wijzigden of verwijderden. Een tik opent die run.

Een taak die je pauzeerde, staat als **{{label backgroundJobs.row.paused}}** onder "{{label backgroundJobs.allJobs}}" tot je hem hervat.

**{{label backgroundJobs.allJobs}}** staat eerst ingeklapt. Uitgeklapt toont het alle andere taken, in de groepen **{{label backgroundJobs.group.syncAndDownloads}}**, **{{label backgroundJobs.group.sectionsAndRoutes}}**, **{{label backgroundJobs.group.libraryUpkeep}}**, **{{label backgroundJobs.group.maps}}** en **{{label backgroundJobs.group.backupsAndExports}}**. Elke rij zegt wanneer de taak voor het laatst liep, of "{{label backgroundJobs.notNeededYet}}" als hij niets te doen had. Veel taken blijven voorgoed in rust. Een taak voor een functie die je niet gebruikt, loopt nooit.

## Na een update of een herstel

Twee taken onder **{{label backgroundJobs.group.libraryUpkeep}}** hebben alleen werk als een update of een herstel iets achterlaat. De rest van de tijd rusten ze.

| Taak | Wat ze doet |
| --- | --- |
| **{{label backgroundJobs.jobTitle.activityFigures}}** | Berekent de beste prestaties, zonetijden, curvecijfers en kaartlijn van activiteiten die zijn opgeslagen voordat Veloq ze bewaarde, uit wat al op je telefoon staat. Haar balk telt activiteiten. **{{label backgroundJobs.controls.runNow}}** start haar meteen. |
| **{{label backgroundJobs.jobTitle.libraryCopy}}** | Haalt na een herbouw de rest van je bibliotheek over. Synchroniseren, secties zoeken en de downloads wachten erop, en hun rijen noemen haar. Ze kan niet worden gestopt, anders zouden ze opnieuw ophalen wat ze overhaalt. |

## De pagina van een taak

Op een rij drukken opent de pagina van die taak. Hij zegt waar de taak voor dient en toont dan:

- **{{label backgroundJobs.page.source.intervalsIcu}}**: het Bron-gedeelte noemt de dienst waar de taak haar gegevens vandaan haalt: intervals.icu, Garmin, de kaarttegelserver of de plekken die je voor back-ups hebt gekozen. Een taak die geen dienst vraagt, toont “{{label backgroundJobs.page.source.thisDevice}}”. De synchronisatie, de metingen, de hoogtedownloads en het opnieuw ophalen tonen ook “{{label backgroundJobs.page.source.weather}}”. Het weer zit mee in de activiteitsgegevens die intervals.icu al stuurt. Geen taak haalt het apart op.
- **{{label backgroundJobs.page.progress}}**: hoeveel activiteiten klaar zijn van het totaal en, terwijl hij loopt, de snelheid en de resterende tijd.
- **{{label backgroundJobs.page.limits}}**: het aandeel van de verzoeken van die dag aan intervals.icu dat de taak heeft gebruikt en wanneer het reset, een pauze als de server of de verzoeklimiet hem heeft gestopt, en de taak waarachter hij wacht.
- **{{label backgroundJobs.errors.title}}**: wat er misging, gegroepeerd per reden met een aantal. Op een reden drukken opent de activiteiten die erdoor mislukten.
- **{{label backgroundJobs.page.runs}}**: de meest recente runs, elk met wanneer hij liep, wat hij deed, hoe hij eindigde en hoe lang hij duurde. **{{label backgroundJobs.page.olderRuns}}** haalt de runs daarvoor erbij.

Een wachttijd wordt één keer genoemd, onder de titel, zoals „De downloads van vandaag zijn opgebruikt door andere activiteitsgegevens, hervat 11:18”. **{{label backgroundJobs.page.limits}}** houdt het gebruikte aandeel en de resettijd vast, en een knop die niet kan geeft zijn eigen reden.

**{{label backgroundJobs.jobTitle.originalFiles}}** zegt waarom het bestaat: vanaf versie 0.5 bewaart Veloq het originele bestand van elke activiteit op je telefoon, zodat je bibliotheek van jou is en je er een back-up van kunt maken. De bestanden komen een paar tegelijk binnen op de achtergrond, en er wacht niets anders op.

De Garmin-pull biedt Pauze en Run annuleren aan terwijl hij draait. Een pauze duurt tot je hervat, en Hervatten gaat verder vanaf de maand die de pull had bereikt. Run annuleren beëindigt de ronde en houdt niets vast. Weigert Garmin de sleutel, dan biedt de pagina een link naar de Garmin-pagina, waar de sleutel wordt vervangen.

Wat elke knop doet:

- **{{label backgroundJobs.controls.pause}}** houdt de taak tegen om meer op te vragen tot je hervat.
- **{{label backgroundJobs.controls.resume}}** gaat verder waar hij stopte.
- **{{label backgroundJobs.controls.runNow}}** start de taak nu, in plaats van op zijn beurt te wachten.
- **{{label backgroundJobs.controls.cancelRun}}** beëindigt de run op het eerstvolgende veilige punt. Wat een annulering kost, hangt van de taak af. Een geannuleerde sectiezoektocht gooit zijn werk tot dan toe weg, een geannuleerde back-up gooit het bestand weg dat wordt geschreven, een geannuleerde herbouw draait bij de volgende start opnieuw, en een geannuleerde import houdt wat al is opgeslagen.
- **{{label backgroundJobs.controls.retryFailed}}** vraagt opnieuw om de activiteiten die de taak heeft opgegeven.

Een knop die niet kan, zegt waarom: de taak wacht achter een andere, routematching staat uit, er is niets te doen, je bent offline of uitgelogd, of een blokkade duurt tot een tijd die ze noemt.

{{walk background-job-page}}

## De back-up

De back-uptaak loopt terwijl Veloq het back-upbestand op je telefoon schrijft en terwijl het elke bestemming een kopie stuurt. Met het geschreven bestand is het niet klaar. Een bestemming die haar kopie niet kreeg, houdt de taak van klaar:

- Zolang een kopie nog openstaat, wacht de taak, en de volgende sync, start of verbinding stuurt haar opnieuw. Offline wacht ze op de verbinding.
- Een bestemming die de aanmelding weigert, vol is, of via haar map of pad niet te bereiken is, heeft je meteen nodig. De taak schuift naar het blok Heeft jou nodig en noemt die bestemming.
- Een bestemming die niet antwoordde, heeft je pas nodig als ze drie dagen faalt, dus een nacht offline wordt nooit rood. Het scherm Back-up en herstel geeft hetzelfde antwoord.

Op de eigen pagina van de back-up toont **{{label backgroundJobs.page.destinations}}** elke bestemming. Een bestemming die haar kopie kreeg, leest verstuurd, met de tijd. Een bestemming die nog een kopie tegoed heeft, leest tegoed sinds een datum, met **{{label backgroundJobs.page.sendAgain}}**, dat de openstaande kopieën opnieuw verstuurt. **{{label backgroundJobs.page.backupSettings}}** opent de back-upinstellingen, waar je bestemmingen kiest.

Run annuleren stopt ook het versturen, zodra de bestemming die bezig is klaar is. De bestemmingen die het niet bereikte, houden hun kopie tegoed.

## Het detail van een run

Op een run drukken opent zijn detail:

- **{{label backgroundJobs.run.why}}**: de reden dat de run eindigde, en wat hij voor een latere run liet liggen, of dat hij niets liet liggen.
- **{{label backgroundJobs.run.when}}**: wanneer hij begon en eindigde, en hoe lang hij duurde.
- **{{label backgroundJobs.run.counts}}**: wat hij oppakte, toevoegde, wijzigde, uit dienst nam en waar hij faalde, elk in de eenheid die de taak telt, zoals activiteiten, secties, tegels of bestanden. Een telling die de taak niet meet, wordt niet getoond. Een herbouw waarvan de tellingen op de hoogtegegevens wachten, toont in plaats daarvan **{{label backgroundJobs.run.countsOwed}}**, tot het downloaden klaar is.

Een sync noemt de activiteiten die hij toevoegde en wijzigde, telt de activiteiten die intervals.icu verlieten als uit dienst genomen en laat een run achter, ook als hij alleen verwijderde. De verwijderde activiteiten staan in de eigen geschiedenis van de activiteit.

Onder de tellingen noemt de run wat hij aanraakte, een groep per soort ding en wat hij ermee deed. **{{label backgroundJobs.run.groups.trigger}}** noemt de activiteiten die hem wakker maakten. De secties en routes die hij vormde, opnieuw sneed, samenvoegde of ophief, komen uit hun eigen geschiedenis. Een sectie die je in dezelfde seconde met de hand opnieuw snijdt, blijft dus van jou en staat niet bij de run. Elke groep geeft zijn volle aantal en zijn eerste 50, en **{{label backgroundJobs.run.showMore}}** haalt de rest erbij.

Op een sectie drukken opent precies die wijziging in de geschiedenis van de sectie, ook bij een sectie die er niet meer is. Een route, een activiteit en een opname openen hun eigen pagina. Een activiteit die sindsdien verwijderd is, staat er met haar naam en opent niets.

Wat mislukte, is de eigen lijst van de run: elk item met de reden waarom het mislukte, en het blijft staan nadat een latere run het wel lukte. Een run van voordat Veloq bijhield wat elke run aanraakte, zegt "{{label backgroundJobs.run.notListed}}" en toont in plaats daarvan de **{{label backgroundJobs.errors.title}}** die uit zijn tijd nog staan.

**{{label backgroundJobs.run.openJob}}** brengt je naar de pagina van de taak, waar de bedieningselementen staan.

{{walk background-job-run}}

Een run eindigt op een van deze manieren:

- {{label backgroundJobs.run.end.finished}}.
- {{label backgroundJobs.run.end.dayShareSpent}}.
- {{label backgroundJobs.run.end.serverWait}}.
- {{label backgroundJobs.run.end.offline}}.
- {{label backgroundJobs.run.end.stopped}}.
- {{label backgroundJobs.run.end.appClosed}}.
- {{label backgroundJobs.run.end.outOfReach}}.
- Hij mislukte, met de reden genoemd.

Een run die is vastgelegd voordat Veloq het einde van elke run bijhield zegt "{{label backgroundJobs.run.end.unknown}}".
