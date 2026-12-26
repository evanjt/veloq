---
title: Indstillingsskærmen, række for række
description: Hvor hver indstilling står på fanen Indstillinger, hvilke rækker der kun nogle gange vises, og hvad valgene under Visning, Kort og Lager er.
sidebar:
  order: 3
translatedFrom: 25c1ca6b7e04871e728c1b0287f81305fd1a1a02
claims:
  - says: The Settings tab is an account row, then the groups Appearance, Data and recording, Library and backup, Support, About and Developer, then the version line.
    proof: src/features/settings/screens/SettingsTabScreen.tsx#SettingsScreenContent
  - says: The Training plan page holds the plan reminder and, with an intervals.icu account, the Keep my plan in step switch.
    proof: src/features/settings/components/PlanSettingsPage.tsx
  - says: The Activity history row shows only while an intervals.icu source is connected.
    proof: src/shared/app/historyRange.ts#useHistoryRangeOffered
  - says: Display holds appearance, units, form, primary sport and language.
    proof: src/features/settings/components/DisplaySettings.tsx
  - says: 3D terrain is Off, Smart or Always, and Smart draws 3D when the lowest and highest points of a route are far enough apart.
    proof: src/features/maps/lib/cameraAngle.ts
  - says: The map tile limit is chosen from a short list and has a default.
    proof: src/features/maps/lib/tileCacheBudget.ts#TILE_CACHE_BUDGET_CHOICES_MB
  - says: The Developer group holds Experimental features and one crash log row, which opens the log and shares it from there, and the Debug mode switch and the dashboard appear once the version line is tapped enough times.
    proof: src/features/settings/components/DeveloperSection.tsx#useVersionUnlockTap
  - says: A pending backup shows on the Backup and restore row as paused until the recovery key is saved.
    proof: src/features/settings/screens/SettingsTabScreen.tsx#lastBackupText
---

Det her er fanen Indstillinger, som den er bygget, gruppe for gruppe. En række markeret "nogle gange" er skjult, indtil det, den kræver, er der.

## Fanen, fra top til bund

Øverst rækken **{{label settings.account}}**, som åbner din konto. En offlinerække vises over den, når telefonen ikke har netværk, og et kort om optagetilladelse vises, når optagelse har brug for en. Ikonet for tilkoblede enheder sidder øverst til højre på fanen.

| Gruppe | Rækker |
|---|---|
| {{label settings.groupShows}} | {{label settings.display}}, {{label settings.maps}}, {{label settings.summaryCard}} og **{{label layout.editScreens}}**, én række, der lister hver skærm, du kan arrangere |
| {{label settings.groupCollects}} | {{label settings.activityHistory}} (nogle gange), {{label thresholds.title}}, {{label planReminder.pageTitle}}, {{label recording.settings}}, {{label sensors.title}}, {{label notifications.settings.title}} |
| {{label settings.groupKeeps}} | {{label settings.routesAndSections}}, {{label backup.title}}, {{label remoteLink.title}}, {{label importCollection.title}}, {{label settings.storage}} |
| {{label settings.support}} | {{label support.review}}, {{label support.forum}} og, når det tilbydes, {{label support.tipTitle}} og et link til at abonnere på intervals.icu |
| {{label settings.groupAbout}} | {{label settings.appTour}}, {{label settings.releaseNotes}}, {{label about.title}} |
| {{label about.developer}} | {{label experimental.title}}, {{label support.viewCrashLog}} og, med fejlsøgningstilstand låst op, kontakten {{label settings.debugMode}} og udviklerdashboardet, når den er slået til |

Under grupperne står versionslinjen. {{fact debug.unlockTaps}} tryk på den, hvert inden for {{fact debug.unlockSeconds}} sekunder efter det forrige, låser kontakten **{{label settings.debugMode}}** op. At slå fejlsøgningstilstand til tilføjer udviklerdashboardet og diagnostik på aktivitets-, stræknings- og rutesider.

Rækken **Backup & restore** har en note i stedet for en dato, mens backups er sat på pause for gendannelsesnøglen, og viser kun datoen for den sidste backup, mens automatisk backup er slået til.

## {{label settings.display}}

**{{label settings.appearance}}** er System, Lys eller Mørk. **{{label settings.units}}** er Auto, Metrisk eller Imperial, hvor Auto bruger din intervals.icu-præference, når en er forbundet, og ellers telefonens regionale indstillinger. **{{label settings.formDisplay}}** er Auto, Absolut eller Procent. **{{label settings.primarySport}}** er Cykling, Løb eller Svømning. **{{label settings.language}}** lister de sprog, appen er oversat til, som er {{fact app.locales.length}} lokaliteter, regionale varianter medregnet.

## {{label settings.maps}}

**{{label settings.terrain3D}}** er Fra, Smart eller Altid. Smart tegner feedkort og aktivitetskort i 3D, når en ruters laveste og højeste punkt ligger {{fact maps.smartReliefMetres}} m eller mere fra hinanden. **{{label settings.defaultStyle}}** vælger basiskortet, og **{{label settings.smartFallback}}** siger, hvad en smart satellitstil falder tilbage på, hvor billederne er dårlige. **{{label settings.customiseByActivity}}** sætter en kortstil for hver type aktivitet. Heatmappet og listen over de aktiviteter, der er skjult fra det, er her også, og at slå heatmappet fra sletter dets fliser.

## {{label settings.storage}}

**{{label settings.tileCacheLimit}}** er en af {{fact maps.tileBudgetChoicesMb}} MB og starter ved {{fact maps.tileBudgetDefaultMb}}. En megabyte er her en million bytes. **{{label settings.clearMapCaches}}**, som vises, når der er en kortcache at rydde, fjerner kortfliser, heatmapfliser og 3D-forhåndsvisninger, og de kommer tilbage, når du bruger kortene. **{{label settings.clearAllReload}}** rydder cachede aktiviteter, spor og rutematchning og henter dem igen, og er ikke tilgængelig i demoen. Aktiviteter og strømme slettes aldrig efter alder.

## {{label planReminder.pageTitle}}

Siden rummer planpåmindelsen, **{{label planReminder.switch}}**, slået fra, indtil du slår den til. Den nævner dagens pas og løb hver morgen, siger intet på en tom dag, og telefonen rummer 14 dage af dem, så de stopper, hvis du ikke åbner Veloq i 14 dage. Med en intervals.icu-konto har den også en gruppe **{{label planExchange.group}}** med **{{label planExchange.switch}}**, slået fra, indtil du slår den til, og under den én linje om, hvornår den sidst sendte, og hvor mange poster der venter. En urlinje siger, hvilke ure intervals.icu sender træningspas til. Hvad kontakten sender, de to tilladelser den beder om, og hvad det gør at slå den fra, står under [udveksling af planer](../../../sources/exchanging-plans/).

## {{label settings.activityHistory}}

Vises kun, mens en intervals.icu-kilde er forbundet. Vinduet starter ved {{fact sync.activityDays}} dage. Slideren går kun længere tilbage og viser omtrent, hvor mange aktiviteter det er, og en nedre grænse for, hvor lang tid de tager, fordi intervals.icu begrænser, hvor hurtigt der kan bedes om dem.
