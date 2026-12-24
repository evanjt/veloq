---
title: Een sectie herstellen
description: Hernoemen, bijsnijden, samenvoegen, uitzetten, en wat elk met je tijden doet.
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

De detectie krijgt de meeste secties goed en een paar fout. Elke correctie hieronder is aan jou om te maken en aan jou om ongedaan te maken.

## Hernoemen

Tik op **{{label sections.renameTitle}}** en typ een naam die je herkent.

{{walk section-rename}}

## Bijsnijden

Sleep de begin- en eindhandvatten om de sectie af te knippen waar je wilt. Een bijsnijding moet minstens {{fact sections.minTrimPoints}} punten van de lijn houden, anders wordt ze geweigerd. Een bijgesneden sectie is een ander stuk weg, dus zijn tijden worden over de nieuwe lijn gemeten.

{{walk section-trim}}

## Samenvoegen

Twee secties die eigenlijk één weg zijn, kunnen worden samengevoegd. Heeft een sectie een gelijkende in de buurt, dan toont zijn pagina een melding daarover. Tik op de melding en het blad **{{label sections.mergeSections}}** opent. Kies de andere sectie. Veloq bouwt de behouden sectie opnieuw over de activiteiten van beide.

{{gallery merge-confirm candidates}}

Voordat het iets schrijft, toont het voorbeeld welke activiteiten een samenvoeging zou weglaten. Dat zijn activiteiten zonder passage over de behouden lijn. De activiteit blijft in je bibliotheek. Hij telt alleen niet mee op die sectie.

## Uitzetten

Een sectie die je niet wilt kan worden uitgezet en later weer aangezet. Open het menu van de sectie en kies **{{label sections.removeSection}}**.

{{walk section-switch-off}}

## Als een correctie niet blijft hangen

Secties opnieuw zoeken is een aparte actie, **{{label settings.reanalyzeSections}}**. Ze laat de secties die je hebt bijgesneden of uitgezet met rust.

{{walk detection-rescan}}
