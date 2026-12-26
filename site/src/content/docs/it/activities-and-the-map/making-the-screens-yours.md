---
title: Rendi tue le schermate
description: Quali blocchi mostra ogni schermata, in che ordine e come cambiarli.
sidebar:
  order: 8
translatedFrom: f471fc9df6c14534e9c8b25cebe0ed82408382d9
claims:
  - says: Edit screens turns blocks on or off and moves them up or down, and Done saves, Cancel leaves and Reset to default restores.
    proof: src/features/settings/screens/EditLayoutSheet.tsx
  - says: The screens that can be edited are section, route, fitness, activity, the feed card and insights.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screen_layout.rs
  - says: On the activity screen the charts are always shown, and zones and stat cards can be switched on or off but their order does not change.
    proof: src/features/activity/components/ActivityChartsSection.tsx
  - says: On the feed card the duration is always shown.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screen_layout.rs
---

Non tutti vogliono la stessa schermata. Un nuotatore non se ne fa niente di una corsia della potenza, e a un runner non serve la cadenza su ogni scheda del feed. La maggior parte delle schermate ti lascia scegliere cosa mostrare.

## Modifica le schermate

Apri le impostazioni, poi **{{label layout.editScreens}}**. Scegli una schermata, poi attiva o disattiva i suoi blocchi e spostali su o giù. **{{label common.done}}** salva, **{{label common.cancel}}** lascia tutto com'era e **{{label layout.reset}}** rimette le cose a posto.

{{walk settings-edit-screens}}

{{walk tab-settings}}

Ci arrivi anche dalla schermata stessa: dal menu a pressione lunga della scheda del feed, da una nota in fondo ai grafici che dice quanti blocchi sono nascosti, e le schermate di sezione, percorso, forma e attività hanno ciascuna una strada d'accesso, quella dell'attività nel menu della sua intestazione.

Cosa si può modificare:

- Pagine **Sezione** e **percorso**: i loro blocchi. Il blocco prestazioni di una sezione è sempre visibile.
- **Forma**: i suoi blocchi.
- **Attività**: i grafici sono sempre visibili. Zone e schede delle statistiche si possono attivare o disattivare, ma il loro ordine non cambia. Tredici corsie dei grafici restano spente finché non le scegli, e il loro ordine cambia.
- **Scheda del feed**: distanza, durata e dislivello. La durata è sempre visibile.
- **Approfondimenti**: quali categorie compaiono. Si possono nascondere ma non riordinare.

Una categoria che porta con sé uno sport (record, tendenze, percorsi, tendenze di efficienza, record scaduti e cambi di sezione) apre una pagina con una parte Sport. Ha un interruttore per ogni famiglia di sport della tua libreria, tutti attivi all'inizio. Spegnere una famiglia toglie le sue righe da quella categoria e dal widget Approfondimenti. Una libreria con una sola famiglia non mostra interruttori.

## La scheda riepilogo

La scheda in cima al feed ha una pagina tutta sua, **{{label settings.summaryCard}}**: se mostrarla, se mostrare la sua sparkline e quali cifre porta. Vedi [il feed](../the-feed/).
