---
title: Un giro in Connect
description: La cornice della pagina Connect, le pagine al suo interno, cosa sa fare che il telefono non fa e cosa resta solo sul telefono.
sidebar:
  order: 3
translatedFrom: e7b334b6e7a66e6e94c3c5b063193a0b09a239fe
claims:
  - says: The sidebar groups the pages as Training, Analysis and Strength, with Library and Settings at the foot.
    proof: web/connect/pages.ts
  - says: Every page, filter and selection has its own address, so Back, bookmarks and copied links work.
    proof: web/connect/router.ts
  - says: Saved views are kept on the phone, so every linked browser sees them.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/saved_views.rs
  - says: The page keeps a copy that anyone who can use that browser can read, and draws pages it already holds without the phone, dated as of the last sync.
    proof: web/connect/copy.ts
  - says: Every edit offers undo in a toast.
    proof: web/connect/ui/Toast.tsx
  - says: Maps, Summary card, Notifications and Backup show on the computer and do not change there.
    proof: web/connect/settings.ts
  - says: Each chart can be viewed as a table, saved as a CSV or saved as an image.
    proof: web/connect/charts/ChartToolbar.tsx
---

Connect è Veloq su uno schermo largo, che legge la libreria sul tuo telefono. Questa pagina ne è la mappa. Se non l'hai ancora fatto, prima viene [collegare un computer](../linking-a-computer/).

{{walk connect-frame}}

## La cornice

A sinistra c'è la barra laterale, a gruppi. **Training** contiene Activities, Calendar, Map, Routes e Sections. **Analysis** contiene Fitness, Volume, Curves, Zones, Periods, Explore e Insights. **Strength** contiene Strength, Exercises e Workouts. Library e Settings stanno in fondo, e una Live session compare nella barra in alto solo mentre il telefono ne sta registrando una.

In alto trovi la ricerca, il chip della connessione e un menu dell'account con lingua, tema, dimensione del testo, l'interruttore della copia e uno per spegnere le scorciatoie a un tasto. Premi `Ctrl K` (`⌘ K` su Mac) per la palette dei comandi, e `?` per i tasti. Anche ogni pagina ha un suo tasto breve, elencato in [scorciatoie da tastiera](../advanced/keyboard-shortcuts/).

Ogni pagina, filtro e selezione sta nell'indirizzo, quindi Indietro funziona, un segnalibro ti riporta alla stessa tabella filtrata e un link copiato apre la stessa vista in un altro browser collegato.

## Cosa aggiunge uno schermo largo

- **Activities** è un'unica tabella di tutto, con filtri per sport, distanza, tempo e altro, colonne che scegli e ridimensioni, totali e raggruppamento per etichetta. Seleziona righe per confrontarle, etichettarle, nasconderle dalla heatmap o esportarle.
- **Compare** mette due o più attività, sezioni o esercizi sugli stessi assi.
- **Fitness, Volume, Curves, Zones e Periods** prendono un intervallo di date e lo disegnano più grande di quanto possa fare un telefono. Periods mette due intervalli uno accanto all'altro.
- **Explore** traccia qualsiasi cifra contro qualsiasi altra e adatta una retta. [Le pagine di analisi](../advanced/the-analysis-pages/) spiegano come.
- **Sections** e **Routes** hanno gli elenchi e la modifica. La pagina di una sezione tiene la sua cronologia sotto la scheda {{label connectPage.sections.history}}, e quella di un percorso finisce con la propria, una pagina alla volta. Una sezione che non c'è più mostra comunque la sua cronologia, e il link di modifica di un'attività la apre a quella voce. Il [laboratorio di rilevamento](../advanced/the-detection-lab/) prova le impostazioni delle sezioni su una mappa prima che tu le tenga.
- **Workouts** costruisce un allenamento di forza salvato usando la tastiera.

Le viste che salvi restano sul telefono, quindi ogni browser collegato le vede.

## Grafici e tabelle come file

Ogni grafico ha un menu per vederlo come tabella, salvare il CSV o salvare un'immagine. Una tabella salva le colonne che vedi.

## Cambiare le cose

Le modifiche fatte qui vengono fatte sul telefono. Dove una modifica si può annullare, il suo avviso offre di annullarla, e `Ctrl Z` annulla l'ultima. Una modifica ha bisogno del telefono: se Veloq non è aperto e davanti a te, la pagina lo dice e aspetta. Leggere funziona anche senza.

## Lavori in background

Library elenca ogni lavoro che il telefono esegue, sotto il suo gruppo. Ogni riga mostra lo stato del lavoro, cosa aspetta e la sua ultima esecuzione. Un computer collegato con il diritto di modifica ottiene anche i pulsanti che il telefono offre per quel lavoro, come Pause e Run now. Annullare un backup o un'esecuzione di sezioni chiede prima conferma, come fa il telefono. Un computer collegato in sola lettura vede l'elenco e nessun pulsante.

## Cosa resta sul telefono

Alcune impostazioni si leggono qui e si cambiano sul telefono: mappe, card di riepilogo e notifiche, e la pagina del back-up si limita a riferire. Sensori, registrazione, account, back-up e ripristino e la pulizia della cache sono solo sul telefono. Non c'è modo di eliminare una singola attività, né qui né sul telefono fuori da un pannello di debug. Nasconderla dalla heatmap, escluderla da un percorso ed eliminare l'intera libreria sono le opzioni che esistono.

## Lavorare senza il telefono

Con la copia attiva, le pagine già conservate si aprono senza il telefono e dicono **As of** con l'ora. Una pagina non conservata dice che ha bisogno del tuo telefono. [Collegare un computer](../linking-a-computer/) spiega come spegnere la copia.
