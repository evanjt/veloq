---
title: Eksperimentelle funktioner
description: De fem uafsluttede funktioner bag en kontakt, hvad hver tilføjer, og hvad det forpligter dig til at slå en til.
sidebar:
  order: 5
translatedFrom: ff829c332791b32b7b5a8785b8e7cb4ce6697ac2
claims:
  - says: There are five experimental features, each off until turned on, and no switch turns them all on.
    proof: src/features/settings/lib/experimentalFeatures.ts#EXPERIMENTAL_FEATURES
  - says: A surface that belongs to a feature shows only while that feature is explicitly on.
    proof: src/features/settings/lib/experimental.ts#isExperimentalOn
  - says: The experimental page sits in the Developer group of Settings.
    proof: src/features/settings/components/DeveloperSection.tsx#DeveloperSection
  - says: Section correlations is a card on section pages, and its list chip needs a source that serves wellness.
    proof: src/features/routes/hooks/useWellnessLinksShown.ts#useWellnessLinksShown
  - says: Check Garmin in the background is a switch of its own, and the background check reads it.
    proof: modules/veloqrs/rust/veloqrs/src/push/garmin_check.rs#EXPERIMENTAL_FEATURE
  - says: Climbing bests is a section of the best efforts screen.
    proof: src/features/fitness/screens/BestEffortsScreen.tsx#ClimbingSection
  - says: Update activities from Garmin gates the swap, the stub update, the automatic swap and the upload of originals that change intervals.icu's copy.
    proof: src/features/settings/lib/experimental.ts#garminAccountShown
  - says: Grade adjusted draws both directions of a running section or route on one plot.
    proof: src/features/routes/components/section/PerformanceChartPanel.tsx
---

Fem funktioner i Veloq er forhåndsvisninger. De er slået fra, de er skjult, mens de er slået fra, og hver slås til med sin egen kontakt. Denne side er det eneste sted, de beskrives. De andre sider udelader dem og linker hertil.

Åbn **{{label experimental.title}}** i gruppen **{{label about.developer}}** nederst i Indstillinger. Rækken viser, hvor mange der er slået til.

Siden åbner med en note: {{label experimental.previewNote}} En kontakt er kun en kontakt for den ene funktion, og der er ingen hovedkontakt.

## Hvad der ligger bag en kontakt

### {{label experimental.sectionCorrelations.title}}

{{label experimental.sectionCorrelations.blurb}} Når du slår den til, kommer der et kort på strækningssider, der stiller wellnessmålinger, som søvn eller hvilepuls, ved siden af din fart på strækningen, og en chip på listen over strækninger. Chippen kræver en kilde, der leverer wellness.

### {{label experimental.garminUpdate.title}}

{{label experimental.garminUpdate.blurb}} Fire ting ændrer **din intervals.icu-konto** og ligger derfor bag denne kontakt: at bytte en kopi ud med Garmins fil, at opdatere en pladsholderaktivitet, det automatiske bytte og upload af originale filer. Selve Garmin-forbindelsen, med sit login og sin hentning, ligger ikke bag den. Kun et demobibliotek har sine Garmin-skærme bag kontakten, da en demo ikke har nogen Garmin at forbinde.

### {{label experimental.garminBackgroundCheck.title}}

{{label experimental.garminBackgroundCheck.blurb}} Den er slået fra, indtil du slår den til, og uden en Garmin-nøgle siger tjekket det og beder ikke Garmin om noget.

### {{label experimental.climbingBests.title}}

{{label experimental.climbingBests.blurb}} Den tilføjer en klatresektion til skærmen med bedste indsatser, for de sportsgrene, der klatrer.

### {{label experimental.gradeAdjusted.title}} ({{label experimental.beta}})

{{label experimental.gradeAdjusted.blurb}} Diagrammerne for en løbestrækning eller rute får en visning, der lægger begge retninger på ét plot, som tempo omregnet til fladt terræn.

## Hvad det forpligter dig til at slå en til

Noten på siden siger, at du ved at slå en til accepterer, at dens data kan blive ryddet i en fremtidig opdatering, fordi de er forhåndsvisninger. Hver række har et link, {{label experimental.open}}, til det sted, funktionen vises. For strækningskorrelationer og tempo justeret for stigning er det en eksempelstrækning fra dit bibliotek, og rækken siger det, når intet i dit bibliotek viser funktionen endnu. For de andre er det Garmin-skærmen, som begge Garmin-funktioner åbner, og skærmen med bedste indsatser.

## Fejlsøgningstilstand

Fejlsøgningstilstand er ikke en eksperimentel funktion. Den tilføjer et udviklerdashboard og diagnostik på aktivitets-, stræknings- og rutesider og låses op ved at trykke på versionslinjen helt nederst i Indstillinger. [Indstillingsreferencen](../settings-reference/) siger hvordan.
