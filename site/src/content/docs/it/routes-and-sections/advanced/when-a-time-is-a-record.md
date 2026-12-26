---
title: Quando un tempo è un record
description: Perché un'attività ha stabilito o no un record personale su un percorso o su una sezione.
sidebar:
  order: 3
translatedFrom: d9c66e8151b6110d092fb4420a7d8701951bdd8c
claims:
  - says: Passes are ranked within their direction, with 1 for the quickest.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/progress.rs#stamp_ranks
  - says: A pass counts when it is inside the route's distance band and its time is positive and finite.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/progress.rs#counts
  - says: Equal times rank the older pass first, since it set the mark first.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/progress.rs#stamp_ranks
  - says: A pass has a time only when it reaches both gates within the matcher's slack.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/lap_timing.rs
  - says: A route's record counts an attempt only when its distance is within the sport's band of the median distance of the route's attempts in that sport and direction.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/records.rs#counted_for_route_record
  - says: A route's record needs at least three counted outings in that sport and direction.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/records.rs#MIN_ROUTE_RECORD_ATTEMPTS
  - says: The band is 5% for cycling and running and 10% for every other sport.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/records.rs#route_distance_band
  - says: The stored counts and times are recounted when the pass rule changes between versions.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/pass_rule.rs#PASS_RULE_VERSION
---

Hai fatto un percorso o una sezione più veloce di prima e non hai ottenuto il record, oppure
un'attività che pensavi più lenta l'ha ottenuto. Questa pagina dice quali tempi contano e perché.

{{diagram effort-counts-for-record}}

Un record è la tua prestazione contata più veloce in una direzione, per uno sport. Un'attività
nell'altra direzione, o in un altro sport, viene classificata a parte.

Un passaggio fuori dalla fascia di distanza non viene classificato. La tabella dei giri lo segna con "Outside the distance band", e resta in elenco.

Un passaggio il cui tempo è stato proiettato su terreno che la registrazione non copriva viene disegnato, ma viene classificato solo quando nessun passaggio nella sua direzione è stato cronometrato sul terreno. Altrimenti sta fuori dalla classifica, così non prende mai un posto sopra il passaggio che detiene il record.

{{walk section-laps-outside-band}}

## Su una sezione

Ogni passaggio cronometrato conta. Un passaggio è cronometrato quando raggiungi il varco a ogni
estremo della sezione, uno attraverso la sua linea alla partenza e uno all'arrivo. Un passaggio che
non raggiunge entrambi i varchi non ha un tempo, quindi viene disegnato ma non classificato. [Leggere una sezione](../../reading-a-section/) mostra come si tratta un passaggio che si ferma prima.

Una sezione non ha un limite di distanza, perché i suoi due varchi fissano il terreno che viene cronometrato.

## Su un percorso

Un percorso viene cronometrato su un'attività intera, quindi un'attività che ha tagliato un angolo batterebbe il record facendo meno
strada. Per evitarlo, un tentativo conta per il record di un percorso solo quando la sua distanza è vicina
a quella abituale del percorso.

La distanza abituale è la distanza mediana dei tentativi del percorso in quello sport e in quella direzione. La
fascia attorno a essa è {{fact routes.recordBandPercent}}% per ciclismo e corsa, e
{{fact routes.recordBandOtherPercent}}% per ogni altro sport. Il bordo è dentro.

Per esempio, un anello i cui tentativi hanno una mediana di 40 km, percorso in bici, ha una fascia da 38 a 42 km. <!-- figure: a worked example at the current band; the band itself is the fact above -->

| Tentativo | Distanza | Conta |
|---|---|---|
| Tagliato corto | 38,5 km | No, fuori fascia, quindi viene disegnato ma non prende mai il record <!-- figure: an attempt in the worked example --> |
| Fatto come al solito | 40,2 km | Sì <!-- figure: an attempt in the worked example --> |
| Con una piccola deviazione | 41 km | Sì <!-- figure: an attempt in the worked example --> |
| Giro largo | 43 km | No <!-- figure: an attempt in the worked example --> |

Un tentativo fuori fascia resta nel tuo elenco, con il suo tempo. Non può essere il tuo record.

Un percorso ha anche bisogno di almeno tre uscite contate in quello sport e in quella direzione prima che una
qualsiasi sia un record. La più veloce di due non lo è ancora. Le copie della stessa uscita contano una volta. La pagina del percorso, il
feed, la notifica e Insights usano tutti questa regola. Una sezione non ha un minimo del genere.

## Pareggi e due giri

Due prestazioni con lo stesso tempo classificano prima la più vecchia, perché ha fissato il traguardo per prima. Due giri della
stessa uscita vengono classificati nell'ordine in cui sono stati percorsi.

## Quando la regola cambia

Quando una versione cambia cosa conta come passaggio, l'app riconta ogni sezione alla prima apertura successiva e
mostra i vecchi conteggi finché i nuovi non sono pronti.
