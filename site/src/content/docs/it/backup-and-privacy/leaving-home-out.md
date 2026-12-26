---
title: Lasciare fuori casa
description: Come tenere fuori da una traccia condivisa l'inizio e la fine delle tue attività, cioè dove abiti.
sidebar:
  order: 6
translatedFrom: 87ebba184ddbac39fc38a5dde9823dffbc2790e3
claims:
  - says: With a home set and a radius, GPX and FIT files leave out every part of each track inside a displaced circle that holds the radius around home, and only the exported copy is shortened.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/export.rs#PrivacyTrim
  - says: A library export of GPX or FIT files is trimmed the same way as a single share.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/tests/library_export.rs#a_fit_export_is_trimmed_by_the_privacy_radius_as_a_single_share_is
  - says: The decrypted and encrypted library exports are complete copies that keep the home location.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/tests/library_export.rs#a_decrypted_export_keeps_every_record_and_the_original_whole_under_a_privacy_radius
  - says: No backup carries the home coordinates; a backup carries a marker that a home was chosen, and the restore asks for it again.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/record_backup.rs#home_as_marker
  - says: A home that was chosen and is not held trims around where each track starts and stops.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/export.rs#PrivacyTrim
  - says: With no radius chosen yet, each activity file leaves out its start and end.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/export/privacy.rs#UNANSWERED_RADIUS_M
---

Un'attività che parte da casa tua mostra casa tua. Se condividi la traccia o pubblichi il file, è lì che abiti.

## Impostarlo

In **{{label backup.sectionExport}}** apri **{{label settings.exportPrivacyRowTitle}}**.

{{walk backup-export}}

Veloq guarda dove parte la maggior parte delle tue attività. Se un posto spicca, te lo propone, e **{{label settings.exportPrivacyConfirm}}** lo prende come casa. Oppure tocca la mappa per mettere casa dove deve stare. Poi scegli un raggio. Veloq ti dice quante delle tue attività accorcia, prima che tu ci faccia affidamento.

{{walk backup-export-home}}

Con **{{label settings.exportPrivacyTitle}}** attivo, i file GPX e FIT escludono ogni parte di una traccia dentro un cerchio attorno a casa, in qualunque punto dell'attività cada. Quel cerchio non è centrato sulla tua porta: è spostato di un valore tra un terzo e metà del raggio e reso più largo della stessa quantità, così il raggio che hai scelto ci sta sempre dentro e i file condivisi nel tempo non permettono di individuare casa. Lo spostamento è fissato da un segreto conservato sul dispositivo e cambia quando sposti casa. La mappa mostra questo cerchio, e il conteggio delle attività accorciate è calcolato su di esso, comprese le attività che passano vicino a casa a metà percorso. Solo la copia esportata viene accorciata. Niente nella tua libreria cambia, e le tue sezioni e i tuoi tempi sono misurati sulle tracce complete.

## Escludere inizio e fine senza una casa

La prima volta che condividi un'attività, Veloq ti chiede se escludere inizio e fine. Se scegli di sì, ogni file esclude i primi e gli ultimi 250 m della traccia e non viene impostata nessuna casa. **{{label settings.exportPrivacyRowTitle}}** dice allora che inizio e fine sono esclusi, e **{{label settings.exportPrivacyTitle}}** è attivo. Disattivalo per condividere file interi, senza bisogno di una casa. Impostare una casa in seguito accorcia invece attorno a quella. Se non hai ancora scelto, ogni file di attività esclude inizio e fine finché non scegli, e il foglio lo dice. <!-- figure: the 250 m radius, UNANSWERED_RADIUS_M in persistence/export.rs -->

## Cosa copre

- I file GPX e FIT, che tu condivida una sola attività o ne esporti molte.
- Gli stessi file creati dalla pagina Connect, che nella sua pagina Esporta dice se è impostato un accorciamento.

## Cosa non copre

- L'esportazione cifrata e quella decifrata sono copie intere. Tengono la posizione di casa e le tracce complete, perché servono a spostare o conservare la tua libreria, non a condividere.
- Un back-up. Non contiene mai le coordinate di casa. Contiene solo una nota che ne hai scelta una, e dopo un ripristino Veloq ti chiede di impostarla di nuovo.

## Quando un'attività è troppo corta per condividerla

Se l'accorciamento lascia troppo poco di una traccia, Veloq dice che non resta nulla da esportare invece di scrivere un file.
