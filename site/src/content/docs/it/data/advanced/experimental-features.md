---
title: Funzioni sperimentali
description: Le cinque funzioni non finite dietro un interruttore, cosa aggiunge ciascuna, e a cosa ti impegna accenderne una.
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

Cinque funzioni di Veloq sono anteprime. Sono spente, restano nascoste finché sono spente, e ognuna si accende con il suo interruttore. Questa pagina è l'unico posto dove vengono descritte. Le altre pagine le lasciano fuori e rimandano qui.

Apri **{{label experimental.title}}** nel gruppo **{{label about.developer}}** in fondo alle Impostazioni. La riga mostra quante sono accese.

La pagina si apre con una nota: {{label experimental.previewNote}} Un interruttore vale per quella funzione soltanto, e non c'è nessun interruttore generale.

## Cosa c'è dietro un interruttore

### {{label experimental.sectionCorrelations.title}}

{{label experimental.sectionCorrelations.blurb}} Accenderla aggiunge alle pagine delle sezioni una scheda che mette le letture di benessere, come il sonno o la frequenza cardiaca a riposo, accanto alla tua velocità sulla sezione, e un chip nell'elenco delle sezioni. Il chip richiede una fonte che fornisca il benessere.

### {{label experimental.garminUpdate.title}}

{{label experimental.garminUpdate.blurb}} Quattro cose modificano **il tuo account intervals.icu** e quindi stanno dietro questo interruttore: sostituire una copia con il file di Garmin, aggiornare un'attività segnaposto, la sostituzione automatica e il caricamento dei file originali. La connessione a Garmin in sé, con il suo accesso e il suo scaricamento, non sta dietro l'interruttore. Solo una libreria demo tiene le sue schermate Garmin dietro l'interruttore, perché in una demo non c'è nessun Garmin a cui collegarsi.

### {{label experimental.garminBackgroundCheck.title}}

{{label experimental.garminBackgroundCheck.blurb}} È spenta finché non la accendi, e senza una chiave Garmin il controllo lo dice e non chiede niente a Garmin.

### {{label experimental.climbingBests.title}}

{{label experimental.climbingBests.blurb}} Aggiunge una sezione di salita alla schermata dei migliori sforzi, per gli sport che salgono.

### {{label experimental.gradeAdjusted.title}} ({{label experimental.beta}})

{{label experimental.gradeAdjusted.blurb}} I grafici di una sezione o di un percorso di corsa ricevono una vista che mette entrambe le direzioni su un solo grafico, come passo equivalente in piano.

## A cosa ti impegna accenderne una

La nota nella pagina dice che accendendone una accetti che i suoi dati possano essere cancellati in un aggiornamento futuro, perché sono anteprime. Ogni riga ha un link, {{label experimental.open}}, a dove la funzione compare. Per le correlazioni delle sezioni e per il passo corretto in base alla pendenza è una sezione di esempio della tua libreria, e la riga lo dice quando niente nella tua libreria mostra ancora la funzione. Per le altre è la schermata Garmin, che si apre da entrambe le funzioni Garmin, e la schermata dei migliori sforzi.

## Modalità debug

La modalità debug non è una funzione sperimentale. Aggiunge un pannello per sviluppatori e diagnostica sulle pagine di attività, sezioni e percorsi, e si sblocca toccando la riga della versione in fondo alle Impostazioni. [Il riferimento delle Impostazioni](../settings-reference/) dice come.
