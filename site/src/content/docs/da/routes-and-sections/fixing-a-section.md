---
title: Ret en strækning
description: Omdøb, beskær, slå sammen, slå fra, og hvad hver af dem gør ved dine tider.
sidebar:
  order: 4
translatedFrom: 38f29ebf0dd98d60d80d7466f86eb6b36bf12b6c
claims:
  - says: A trim must keep at least five points of the section's line.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/editing.rs#trimmed_line
  - says: A merge rebuilds the kept section's passes against its own line over the activities of both sections.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/merging.rs
  - says: A merge can leave out activities that never pass over the kept line, and the preview lists them before anything is written.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/merging.rs#merge_preview
  - says: A section can be switched off and back on.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/editing/enabled.rs
  - says: Finding sections again leaves trimmed, accepted and switched-off sections as they are.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/mod.rs#is_user_defined
---

Registreringen rammer de fleste strækninger rigtigt og nogle få forkert. Hver rettelse nedenfor er din at lave og din at fortryde.

## Omdøb

Tryk på **{{label sections.renameTitle}}** og skriv et navn, du kan genkende.

{{walk section-rename}}

## Beskær

Træk start- og slut-håndtagene for at skære strækningen, hvor du vil have den. En beskæring skal beholde mindst {{fact sections.minTrimPoints}} punkter af linjen, ellers bliver den afvist. En beskåret strækning er en anden stump vej, så dens tider måles over den nye linje.

{{walk section-trim}}

## Slå sammen

To strækninger, der egentlig er én vej, kan sættes sammen. Når en strækning har en lignende i nærheden, viser dens side en besked om det. Tryk på beskeden, så åbner arket **{{label sections.mergeSections}}**. Vælg den anden strækning. Veloq genopbygger den beholdte strækning over aktiviteterne fra begge.

{{gallery merge-confirm candidates}}

Før noget bliver skrevet, viser forhåndsvisningen de aktiviteter, en sammenlægning ville udelade. Det er aktiviteter uden passage over den beholdte linje. Aktiviteten bliver i dit bibliotek. Den tæller bare ikke på den strækning.

## Slå fra

En strækning, du ikke vil have, kan slås fra og senere slås til igen. Åbn strækningens menu og vælg **{{label sections.removeSection}}**.

{{walk section-switch-off}}

## Når en rettelse ikke holder

At finde strækninger igen er en særskilt handling, **{{label settings.reanalyzeSections}}**. Den lader de strækninger være, du har beskåret eller slået fra.

{{walk detection-rescan}}
