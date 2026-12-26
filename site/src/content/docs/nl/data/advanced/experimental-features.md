---
title: Experimentele functies
description: De zes onafgemaakte functies achter een schakelaar, wat elk toevoegt en waar je je aan bindt als je er een aanzet.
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

Zes functies in Veloq zijn voorproefjes. Ze staan uit, ze blijven verborgen zolang ze uitstaan en elk gaat aan met een eigen schakelaar. Deze pagina is de enige plek waar ze beschreven staan. De andere pagina's laten ze weg en verwijzen hiernaartoe.

Open **{{label experimental.title}}** in de groep **{{label about.developer}}** onderaan Instellingen. De rij laat zien hoeveel er aanstaan.

De pagina opent met een opmerking: {{label experimental.previewNote}} Een schakelaar geldt alleen voor die ene functie. Er is geen hoofdschakelaar.

## Wat er achter een schakelaar zit

### {{label experimental.sectionCorrelations.title}}

{{label experimental.sectionCorrelations.blurb}} Zet je hem aan, dan krijgen sectiepagina's een kaart die welzijnsmetingen, zoals slaap of rusthartslag, naast je snelheid op de sectie legt. Ook komt er een chip op de lijst met secties. De chip heeft een bron nodig die welzijn levert.

### {{label experimental.garminUpdate.title}}

{{label experimental.garminUpdate.blurb}} Vier dingen veranderen **je intervals.icu-account** en staan daarom achter deze schakelaar: een kopie verwisselen voor het bestand van Garmin, een stub-activiteit bijwerken, de automatische verwisseling en het uploaden van originele bestanden. De Garmin-koppeling zelf, met inloggen en ophalen, zit er niet achter. Alleen een demobibliotheek houdt zijn Garmin-schermen achter de schakelaar, want in een demo is er geen Garmin om mee te koppelen. Met de schakelaar aan verschijnt de automatische verwisseling als **{{label backgroundJobs.jobTitle.garminSwap}}** bij de achtergrondtaken, met Pauzeren, Hervatten en Nu uitvoeren.

Dezelfde schakelaar houdt de secties op je horloge actueel terwijl Veloq dicht is. Zet op dinsdag een beste bij een hardlooprondje, open Veloq nooit, en zodra de rit is opgeslagen stuurt de telefoon het Veloq-scherm op je Garmin de nieuwe beste om na te jagen. Het bereikt alleen een horloge dat al secties van het Veloq-scherm heeft ontvangen, het geeft geen melding, en als het horloge buiten bereik is probeert het later opnieuw.

### {{label experimental.garminBackgroundCheck.title}}

{{label experimental.garminBackgroundCheck.blurb}} Hij staat uit tot je hem aanzet. Heb je geen Garmin-sleutel, dan zegt de controle dat en vraagt hij Garmin om niets.

### {{label experimental.climbingBests.title}}

{{label experimental.climbingBests.blurb}} Hij voegt een klimsectie toe aan het scherm met beste inspanningen, voor de sporten waarin je klimt.

### {{label experimental.gradeAdjusted.title}} ({{label experimental.beta}})

{{label experimental.gradeAdjusted.blurb}} De grafieken van een hardloopsectie of -route krijgen een weergave die beide richtingen op één plot zet, als tempo omgerekend naar vlak terrein.

### {{label experimental.usbWatch.title}}

{{label experimental.usbWatch.blurb}} Sluit een Garmin-horloge aan en het horlogescherm toont de activiteiten die je bibliotheek mist, klaar om te lezen. Het heeft een eigen pagina: [Een Garmin-horloge aan een kabel](../../../sources/garmin-watch-cable/).

## Waar je je aan bindt als je er een aanzet

De opmerking op de pagina zegt dat je met het aanzetten accepteert dat de gegevens ervan bij een toekomstige update gewist kunnen worden, want dit zijn voorproefjes. Elke rij heeft een link, {{label experimental.open}}, naar de plek waar de functie te zien is. Bij sectiecorrelaties en grade adjusted is dat een voorbeeldsectie uit je bibliotheek, en de rij zegt het als niets in je bibliotheek de functie al laat zien. Bij de andere is het het Garmin-scherm, dat beide Garmin-functies openen, en het scherm met beste inspanningen. De horlogefunctie heeft geen link, omdat het scherm alleen verschijnt met een horloge aan de kabel.

## Debugmodus

Debugmodus is geen experimentele functie. Hij voegt een ontwikkelaarsdashboard en diagnostiek toe aan activiteits-, sectie- en routepagina's. Je ontgrendelt hem door op de versieregel helemaal onderaan Instellingen te tikken. [De instellingenreferentie](../settings-reference/) zegt hoe.
