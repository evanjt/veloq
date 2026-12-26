---
title: Eksperimentelle funktioner
description: De seks uafsluttede funktioner bag en kontakt, hvad hver tilføjer, og hvad det forpligter dig til at slå en til.
sidebar:
  order: 5
translatedFrom: 01bbb700dc768af28b0806d43d7130813b44f52c
claims:
  - says: There are six experimental features, each off until turned on, and no switch turns them all on.
    proof: src/features/settings/lib/experimentalFeatures.ts#EXPERIMENTAL_FEATURES
  - says: A surface that belongs to a feature shows only while that feature is explicitly on.
    proof: src/features/settings/lib/experimental.ts#isExperimentalOn
  - says: The experimental page sits in the Developer group of Settings.
    proof: src/features/settings/components/DeveloperSection.tsx#DeveloperSection
  - says: Section correlations is a card on section pages, and its list chip needs a source that serves wellness.
    proof: src/features/routes/hooks/useWellnessLinksShown.ts#useWellnessLinksShown
  - says: Check Garmin in the background is a switch of its own, and the background check reads it.
    proof: modules/veloqrs/rust/veloqrs/src/push/garmin_check.rs#EXPERIMENTAL_FEATURE
  - says: The same switch lets Veloq send a Garmin watch the sections it is owed while Veloq is closed, and only to a watch that has taken sections before.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/watch_sections.rs#owed_watches
  - says: Climbing bests is a section of the best efforts screen.
    proof: src/features/fitness/screens/BestEffortsScreen.tsx#ClimbingSection
  - says: Update activities from Garmin gates the swap, the stub update, the automatic swap and the upload of originals that change intervals.icu's copy.
    proof: src/features/settings/lib/experimental.ts#garminAccountShown
  - says: Read a watch over USB reads activities from a Garmin watch on a cable, on Android only, and never writes to the watch.
    proof: src/features/settings/components/WatchImportPage.tsx
  - says: Grade adjusted draws both directions of a running section or route on one plot.
    proof: src/features/routes/components/section/PerformanceChartPanel.tsx
---

Seks funktioner i Veloq er forhåndsvisninger. De er slået fra, de er skjult, mens de er slået fra, og hver slås til med sin egen kontakt. Denne side er det eneste sted, de beskrives. De andre sider udelader dem og linker hertil.

Åbn **{{label experimental.title}}** i gruppen **{{label about.developer}}** nederst i Indstillinger. Rækken viser, hvor mange der er slået til.

Siden åbner med en note: {{label experimental.previewNote}} En kontakt er kun en kontakt for den ene funktion, og der er ingen hovedkontakt.

## Hvad der ligger bag en kontakt

### {{label experimental.sectionCorrelations.title}}

{{label experimental.sectionCorrelations.blurb}} Når du slår den til, kommer der et kort på strækningssider, der stiller wellnessmålinger, som søvn eller hvilepuls, ved siden af din fart på strækningen, og en chip på listen over strækninger. Chippen kræver en kilde, der leverer wellness.

### {{label experimental.garminUpdate.title}}

{{label experimental.garminUpdate.blurb}} Fire ting ændrer **din intervals.icu-konto** og ligger derfor bag denne kontakt: at bytte en kopi ud med Garmins fil, at opdatere en pladsholderaktivitet, det automatiske bytte og upload af originale filer. Selve Garmin-forbindelsen, med sit login og sin hentning, ligger ikke bag den. Kun et demobibliotek har sine Garmin-skærme bag kontakten, da en demo ikke har nogen Garmin at forbinde. Med kontakten slået til vises det automatiske bytte som **{{label backgroundJobs.jobTitle.garminSwap}}** i baggrundsjobbene, med Pause, Genoptag og Kør nu.

### {{label experimental.garminBackgroundCheck.title}}

{{label experimental.garminBackgroundCheck.blurb}} Den er slået fra, indtil du slår den til, og uden en Garmin-nøgle siger tjekket det og beder ikke Garmin om noget.

Samme kontakt holder dit urs strækninger friske, mens Veloq er lukket. Sæt en rekord på en tirsdagstur, åbn aldrig Veloq, og så snart turen er gemt, sender telefonen Veloq-skærmen på dit Garmin den nye rekord at jagte. Det rammer kun et ur, der allerede har taget strækninger fra Veloq-skærmen, det sender ingen notifikation, og er uret uden for rækkevidde, prøver den igen senere.

### {{label experimental.climbingBests.title}}

{{label experimental.climbingBests.blurb}} Den tilføjer en klatresektion til skærmen med bedste indsatser, for de sportsgrene, der klatrer.

### {{label experimental.gradeAdjusted.title}} ({{label experimental.beta}})

{{label experimental.gradeAdjusted.blurb}} Diagrammerne for en løbestrækning eller rute får en visning, der lægger begge retninger på ét plot, som tempo omregnet til fladt terræn.

### {{label experimental.usbWatch.title}}

{{label experimental.usbWatch.blurb}} Sæt et Garmin-ur i, og urskærmen viser de aktiviteter, dit bibliotek mangler, klar til at blive læst. Den har sin egen side: [Et Garmin-ur på et kabel](../../../sources/garmin-watch-cable/).

## Hvad det forpligter dig til at slå en til

Noten på siden siger, at du ved at slå en til accepterer, at dens data kan blive ryddet i en fremtidig opdatering, fordi de er forhåndsvisninger. Hver række har et link, {{label experimental.open}}, til det sted, funktionen vises. For strækningskorrelationer og tempo justeret for stigning er det en eksempelstrækning fra dit bibliotek, og rækken siger det, når intet i dit bibliotek viser funktionen endnu. For de andre er det Garmin-skærmen, som begge Garmin-funktioner åbner, og skærmen med bedste indsatser. Urfunktionen har intet link, da dens skærm kun vises med et ur i kablet.

## Fejlsøgningstilstand

Fejlsøgningstilstand er ikke en eksperimentel funktion. Den tilføjer et udviklerdashboard og diagnostik på aktivitets-, stræknings- og rutesider og låses op ved at trykke på versionslinjen helt nederst i Indstillinger. [Indstillingsreferencen](../settings-reference/) siger hvordan.
