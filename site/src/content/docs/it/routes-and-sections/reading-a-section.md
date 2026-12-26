---
title: Leggere una sezione
description: Cosa significano i tempi nella pagina di una sezione, e perché alcuni sono segnati come stime.
sidebar:
  order: 3
translatedFrom: af4f7f3c366cedc5786e211acf7e4d74da480c32
claims:
  - says: Every pass is timed between two gates, one across the start of the section and one across the end.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/lap_timing.rs
  - says: A pass that stops short of a gate has the missing ground added at its own speed, and a long reach marks the time as estimated.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/lap_timing.rs#ESTIMATED_FROM_PROJECTED_M
  - says: The section page lists the quickest five efforts in each direction.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/progress.rs#BEST_EFFORTS
  - says: With six or more efforts the trend compares the median of the latest three with the median of the three before. With three to five it compares the latest with the first.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/progress.rs#improvement_signal
  - says: The trend on the page reads the efforts in the chosen range and names the month of the oldest one it compared.
    proof: src/features/routes/lib/sectionProgress.ts
  - says: The section's trend on Insights counts only efforts within a number of days of the latest.
    proof: modules/veloqrs/rust/veloqrs/src/stats/trend.rs#TREND_REACH_DAYS
  - says: A pass that is further from a gate than the matcher's slack has no time and is never ranked.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/lap_timing.rs
  - says: The page says why an end stops where it does from the reason the last detect kept nearest that end, and draws no line for an end with none.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/ledger_details.rs#end_reasons
---

La pagina di una sezione è un elenco di ogni volta che l'hai attraversata, messo in ordine.

## Come si prende un tempo

Veloq traccia una linea attraverso la strada all'inizio della sezione e un'altra alla fine. Il tuo tempo è quanto ci hai messo tra le due. Non importa dove il tuo dispositivo abbia registrato un punto, perché l'attraversamento si calcola tra i due punti ai lati della linea. <!-- figure: a count of the fixes either side of a crossing, not a constant -->

Se hai iniziato a registrare qualche metro in ritardo o hai fermato qualche metro in anticipo, Veloq aggiunge il tratto mancante alla velocità che avevi a quell'estremo. Quando ha dovuto aggiungere {{fact sections.estimatedFromMetres}} metri o più, il tempo è segnato **{{label sections.estimated}}** nell'elenco dei giri. Meno di così rientra nel rumore di un attraversamento, quindi il tempo resta normale.

{{gallery section-lap-list estimated-lap}}

Un'attività che non si è mai avvicinata abbastanza a un varco non ha tempo. Conta comunque come passaggio, ma non entra in classifica.

## Dove inizia e dove finisce

Quando molte delle tue attività iniziano o finiscono a un'estremità della sezione, la pagina lo dice: quante delle attività su quel tratto iniziano o finiscono lì e quante proseguono, con la sezione oltre a un tocco di distanza. Una sezione finisce in un posto così solo finché abbastanza traffico prosegue, quindi una linea più lunga può seguire quando ne prosegue di più. [Come si trovano le sezioni](../advanced/how-sections-are-found/) spiega la regola. Un'estremità senza motivo registrato non mostra nessuna riga, come una sezione che hai nominato, fissato o disegnato a mano, finché un rilevamento successivo non ne conserva uno.

## Migliori prestazioni

La pagina elenca le {{fact sections.bestEfforts}} prestazioni più veloci per ogni direzione. Fare una sezione nell'altro senso è un elenco a parte, perché salita e discesa non sono la stessa collina.

{{walk section-best-efforts}}

## La tendenza

La tendenza dice come le prestazioni più recenti si confrontano con quelle prima. Con sei o più prestazioni mette a confronto la mediana delle ultime tre con la mediana delle tre precedenti. Con da tre a cinque confronta l'ultima con la prima. Con meno di tre non dice nulla, perché due punti non fanno una tendenza. <!-- figure: the sentence counts efforts, not a constant -->

La pagina legge le prestazioni nell'intervallo che hai scelto, e la frase nomina il mese della prestazione più vecchia che ha confrontato, per esempio "back to December 2025". La card della sezione in Insights conta all'indietro allo stesso modo ma si ferma a {{fact routes.trendReachDays}} giorni prima dell'ultima prestazione, così una sezione fatta tanto anni fa e una volta questo mese non viene dichiarata più veloce sulla base di quegli anni.

## Piccoli ridisegni

Ogni tanto il rilevatore ridisegna la linea di una sezione e il terreno si muove appena. La cronologia non elenca ognuno di questi. Ne riunisce una serie in un'unica riga attenuata che dà le date coperte dalla serie, conta i ridisegni e dice che il terreno è lo stesso. Racconta solo i ridisegni che hanno spostato il terreno o un'estremità.

## Affidabilità

Ogni sezione porta un punteggio di affidabilità calcolato da quante altre attività stanno sulla sua linea e da quanto le sono vicine. Più attività sulla linea, e più vicine, alzano il punteggio.
