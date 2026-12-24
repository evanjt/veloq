---
title: Achtergrondtaken
description: Wat het scherm met achtergrondtaken opsomt, wat de pagina van een taak toont en wat het detail van een run zegt over hoe hij eindigde.
sidebar:
  order: 1
translatedFrom: a7bef79518c3790b2963f73bb5602565fea956f7
claims:
  - says: The screen lists every background job in rows of one shape, grouped, each with its state, a progress bar and what it waits for.
    proof: src/features/settings/components/BackgroundJobsActivityBar.tsx
  - says: A job's page shows its progress, what limits it, its errors grouped by reason and its last runs, and opens from the job's row.
    proof: src/features/settings/components/BackgroundJobPage.tsx#BackgroundJobPage
  - says: The limits section shows the share of the day's requests used, a hold, and the job it waits behind.
    proof: src/features/settings/components/BackgroundJobPage.tsx#Limits
  - says: Each error reason on a job's page opens the activities that failed for it.
    proof: src/features/settings/components/BackgroundJobPage.tsx#BackgroundJobErrors
  - says: Each run in the last runs opens a detail page for that run.
    proof: src/features/settings/components/BackgroundJobPage.tsx#RunRow
  - says: A run's detail shows why it ended, when it started and finished, how long it took, the counts of what it did, and its errors.
    proof: src/features/settings/components/JobRunDetail.tsx
  - says: A run ends because it finished, the day's share was used up, the server asked it to wait, the connection was lost, it was stopped, the app closed, some items were out of reach, or it failed with a reason.
    proof: src/features/settings/lib/runEnd.ts#backgroundJobs.run.end
  - says: A run's detail says how many items it left for a later run, or that it left none.
    proof: src/features/settings/lib/runEnd.ts#runLeftLine
  - says: A run recorded before the end was kept says the end was not recorded.
    proof: src/features/settings/lib/runEnd.ts#runEndLine
---

Veloq doet wat werk zonder dat erom gevraagd wordt: het haalt nieuwe activiteiten op, downloadt de metingen die ze missen, vindt je secties en schrijft back-ups. Het scherm met achtergrondtaken somt dat werk op en zegt wat elke taak doet.

## De lijst

Het scherm opent vanuit de balk die uit het teken voor achtergrondtaken bovenaan Instellingen groeit. Hij heeft één rij per taak, in dezelfde vorm: de naam van de taak, zijn toestand, een voortgangsbalk terwijl hij loopt en waarop hij wacht als hij niet loopt. De taken staan in groepen: **{{label backgroundJobs.group.syncAndDownloads}}**, **{{label backgroundJobs.group.sectionsAndRoutes}}**, **{{label backgroundJobs.group.libraryUpkeep}}**, **{{label backgroundJobs.group.maps}}** en **{{label backgroundJobs.group.backupsAndExports}}**.

## De pagina van een taak

Op een rij drukken opent de pagina van die taak. Hij zegt waar de taak voor dient en toont dan:

- **{{label backgroundJobs.page.progress}}**: hoeveel activiteiten klaar zijn van het totaal en, terwijl hij loopt, de snelheid en de resterende tijd.
- **{{label backgroundJobs.page.limits}}**: het aandeel van de verzoeken van die dag aan intervals.icu dat de taak heeft gebruikt en wanneer het reset, een pauze als de server of de verzoeklimiet hem heeft gestopt, en de taak waarachter hij wacht.
- **{{label backgroundJobs.errors.title}}**: wat er misging, gegroepeerd per reden met een aantal. Op een reden drukken opent de activiteiten die erdoor mislukten.
- **{{label backgroundJobs.page.runs}}**: de meest recente runs, elk met wanneer hij liep, wat hij deed, hoe hij eindigde en hoe lang hij duurde.

{{walk background-job-page}}

## Het detail van een run

Op een run drukken opent zijn detail:

- **{{label backgroundJobs.run.why}}**: de reden dat de run eindigde, en wat hij voor een latere run liet liggen, of dat hij niets liet liggen.
- **{{label backgroundJobs.run.when}}**: wanneer hij begon en eindigde, en hoe lang hij duurde.
- **{{label backgroundJobs.run.counts}}**: hoeveel activiteiten hij oppakte, toevoegde, wijzigde en uit dienst nam, en hoeveel mislukten.
- **{{label backgroundJobs.errors.title}}**: de fouten die hij naliet, zoals op de pagina van de taak.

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
