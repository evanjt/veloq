---
title: Percorsi e sezioni in cinque minuti
description: Cosa sono percorsi e sezioni, dove stanno nell'app e le due cose da fare per prime.
sidebar:
  order: 2
translatedFrom: 47d53dadff5eb30927239508013bf2c08ddb8f59
claims:
  - says: A route needs at least the minimum length, and its length must be close to the others in its group.
    proof: modules/veloqrs/rust/tracematch/src/grouping.rs#min_route_distance
  - says: A section needs at least the minimum number of visits, a shorter stretch needs more of them, and a large library needs one more.
    proof: modules/veloqrs/rust/tracematch/src/sections/unified.rs#required_visits_for_length
  - says: Detection runs on the phone, and settings let you switch route matching off.
    proof: src/i18n/locales/en-GB.json#routeMatchingOff
  - says: The Climb control on Sections offers one measure at a time, total climb or average grade, and choosing the other clears the band set.
    proof: src/features/routes/components/NarrowingPanel.tsx
  - says: A section's total climb is the figure its row prints, the loss of a descent, the gain of a climb, and none under the least the row prints.
    proof: modules/veloqrs/rust/veloqrs/src/sections/mod.rs#shown_elevation
  - says: A route's climb is the climb of its representative activity, and a route whose activity is under a kilometre has no climb per kilometre.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/routes_screen.rs
  - says: A section or route with no figure for the measure chosen is left out while a band of that measure is set.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/routes_screen.rs
  - says: Sections and routes share one narrowing panel, opened from the filters button on each list.
    proof: src/features/routes/components/NarrowingPanel.tsx
  - says: With the panel shut, each set filter is a chip that removes only itself, and clear all appears once two are set.
    proof: src/features/routes/components/CatalogueListHeader.tsx
  - says: Within keeps the sections and routes within 5, 10, 25 or 50 km of you, and asks for your location first.
    proof: src/features/routes/lib/routesScreenQuery.ts#WITHIN_KM_STEPS
---

Apri **{{label settings.routesAndSections}}** nelle impostazioni per vedere cosa ha trovato Veloq. Tutto in questa pagina viene dalle attività che hai già sincronizzato.

{{walk settings-routes-and-sections}}

## Percorsi

Un percorso è un gruppo di attività che hanno fatto la stessa strada. Due attività entrano nello stesso percorso quando si sovrappongono per almeno il {{fact matching.minMatchPercent}} percento, hanno una lunghezza che differisce di non oltre il {{fact matching.lengthDifferencePercent}} percento e sono lunghe ciascuna almeno {{fact matching.minRouteMetres}} metri. La direzione non conta. Il giro della domenica fatto in senso orario e poi al contrario è un solo percorso.

Il pulsante **{{label narrow.climb}}** restringe l'elenco per dislivello, una misura alla volta. **{{label narrow.climbTotal}}** tiene i percorsi la cui attività rappresentativa è salita entro la fascia, in metri, o piedi con le unità imperiali. **{{label narrow.climbPerKm}}** tiene quelli in cui il dislivello diviso per la lunghezza di quell'attività rientra nella fascia, in metri per chilometro, o piedi per miglio con le unità imperiali. Un'attività sotto il chilometro non ha una cifra per chilometro, quindi il suo percorso resta fuori finché quella fascia è impostata. Un percorso senza dislivello resta fuori ogni volta che è impostata una fascia di dislivello. Scegliere l'altra misura azzera la fascia che avevi impostato.

Tocca **{{label routes.filters}}** per aprire il pannello di restringimento. I pulsanti **Within**, da cinque a cinquanta chilometri, tengono i percorsi entro la distanza che scegli da dove ti trovi. Servono la tua posizione, e finché non la consenti il pannello te la chiede. **{{label narrow.usualTime}}** tiene i percorsi che di solito fai in una fascia di tempo. **{{label narrow.months}}** tiene i percorsi che fai nei mesi che scegli, in qualsiasi combinazione dei dodici. **{{label narrow.length}}** tiene i percorsi in una fascia di lunghezza. Dislivello, lunghezza, tempo abituale e mesi si aprono uno alla volta.

Con il pannello chiuso, ogni filtro impostato compare come chip sopra l'elenco. Tocca la croce di un chip per togliere solo quel filtro. **{{label narrow.clearAll}}** li toglie tutti quando ne sono impostati due o più.

{{walk insights-routes}}

## Sezioni

Una sezione è un pezzo di strada che molte delle tue attività condividono. Veloq ha bisogno di più passaggi su un tratto prima di chiamarlo sezione. Più il tratto è corto, più passaggi servono, da {{fact sections.visitTiers.visits4}} per uno lungo a {{fact sections.visitTiers.visits1}} per uno corto, e una libreria con più di {{fact sections.visitTiers.libraryOver}} attività ne chiede {{fact sections.visitTiers.libraryExtra}} in più. La tabella è in [come si trovano le sezioni](../advanced/how-sections-are-found/).

Ogni sezione tiene una traccia reale: la linea seguita da una delle tue attività. Non è mai la media di più attività.

Il pulsante **{{label narrow.climb}}** restringe l'elenco per dislivello, una misura alla volta. **{{label narrow.climbTotal}}** usa la cifra che stampa ogni riga: la salita di una sezione che sale, la discesa di una che scende, e la maggiore delle due per una che non fa né l'una né l'altra. È in metri, o piedi con le unità imperiali. **{{label narrow.climbGrade}}** usa la pendenza media della sezione in percentuale, con il segno, quindi una discesa ha una pendenza negativa. Una sezione senza cifra per la misura scelta resta fuori finché è impostata una sua fascia, e scegliere l'altra misura azzera la fascia che avevi impostato. Le unità metriche o imperiali seguono l'impostazione in [display, unità e lingua](../../activities-and-the-map/display-units-and-language/).

Tocca **{{label routes.filters}}** per aprire lo stesso pannello di restringimento usato dall'elenco dei percorsi. I pulsanti **Within**, da cinque a cinquanta chilometri, tengono le sezioni entro la distanza che scegli da dove ti trovi, e servono la tua posizione. **{{label narrow.faster}}** e **{{label narrow.slower}}** tengono le sezioni i cui ultimi 3 passaggi sono andati in quella direzione oltre la dispersione propria della sezione, quando ne ha sei. Se ne può impostare solo una delle due. La nota sotto dice: {{label narrow.trendNote}}. **{{label narrow.kindAll}}**, **{{label narrow.kindClimbs}}** e **{{label narrow.kindDescents}}** tengono tutte le sezioni, solo quelle che salgono o solo quelle che scendono. **{{label narrow.lastDone}}** tiene le sezioni che hai fatto negli ultimi 7, 30, 90 o 365 giorni. Dislivello, lunghezza e ultima volta si aprono uno alla volta.

Con il pannello chiuso, ogni filtro impostato compare come chip sopra l'elenco. Tocca la croce di un chip per togliere solo quel filtro. **{{label narrow.clearAll}}** li toglie tutti quando ne sono impostati due o più.

{{walk insights-sections}}

## Due cose da fare per prime

1. Apri una sezione che fai spesso e guarda i suoi migliori risultati. È il modo più rapido per capire a cosa serve la pagina.
2. Dagli un nome che riconoscerai. Rinomina sta nella pagina della sezione.

## Quando sembra sbagliato

Una sezione troppo lunga, troppo corta o che ha inghiottito un parcheggio si può correggere a mano. Vedi [correggere una sezione](../fixing-a-section/). Se tutta la mappa sembra storta, il punto di partenza sono le impostazioni, e [la taratura](../advanced/tuning/) spiega cosa fa ciascuna.

Se spegni il confronto dei percorsi nelle impostazioni, Veloq smette di raggruppare le attività. Quello che ha già trovato resta dov'è.
