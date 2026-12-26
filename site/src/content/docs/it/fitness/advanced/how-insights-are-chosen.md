---
title: Come vengono scelti gli insight
description: Cosa fa comparire una carta in Insights, come le carte vengono classificate tra loro e perché alcune restano fuori.
sidebar:
  order: 5
translatedFrom: 38a0e1f0e61a1960e74d8ecee1d5c799e91a855b
claims:
  - says: Insights are chosen by rules in the app's engine from your own library, with no model and no server.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/insights/rank.rs#rank
  - says: The section trend card counts the sections that got faster and slower, and lists the faster ones first by their gain, then the unchanged ones, then the slower ones by their loss.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/insights/section_trend.rs#by_relative_change
  - says: One route with a recent record or a trend gets a card of its own, and two or more share one card that counts them.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/insights/route.rs#candidate
  - says: A section that changed is named once, by its newest change, and only so many changed sections are named at a time.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/insights/section_changed.rs#LIMIT
  - says: A card's triggering event must be recent enough, and the age limit differs by card.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/insights/rank.rs#window_days
  - says: Some cards need a minimum number of efforts before they speak.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/insights/efficiency.rs#MIN_EFFORTS
  - says: A heart rate trend compares a section's most recent activities with the ones before them, needs a number of activities before it gives a direction, and a change past its margin and over a share of mean heart rate.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/derivations.rs#efficiency_claim
  - says: A card's score is the sum of its priority, confidence, card kind, specificity, self comparison, signal and section terms.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/insights/rank.rs#score
  - says: Specificity gives credit for a number, a place and a date other than now, read from what the card says rather than its words, so a card ranks the same in every language.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/insights/rank.rs#specificity
  - says: Signal gives credit for a move between half and two standard deviations, and less above that.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/insights/rank.rs#signal
  - says: Confidence is the observations behind a card over the number at which that kind of card is as sure as it gets, up to one.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/insights/mod.rs#confidence_from
  - says: A card that compares you with yourself earns a bonus.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/insights/rank.rs#temporal_self
  - says: A section's relevance is a weighted blend of recency, improvement, unusualness and engagement.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/ranking/pooled.rs#compose
  - says: Recency falls off with the days since the section was last ridden.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/ranking.rs#recency_score
  - says: The total and the number per kind of card are capped, and an improvement waiting outside a kind's slots takes the place of a decline inside them.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/insights/rank.rs#MAX_TOTAL
  - says: A section story about a section a recent record or a stronger story already covers is left out.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/insights/rank.rs#COVERED_BY_STORY
  - says: A card for a fitness milestone compares the latest estimated FTP with a reading 30 to 112 days earlier, is dated by the day the reading cleared its threshold, and leaves after 28 days.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/derivations/pooled/trends.rs#INSIGHT_STEP_LIFE_DAYS
  - says: A route record needs three attempts.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/records.rs#MIN_ROUTE_RECORD_ATTEMPTS
  - says: A week against last week appears when the change reaches a share.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/insights/period_comparison.rs#is_material
  - says: A heart rate variability card is always given, including when the week shows no clear change.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness.rs#HRV_WORTHWHILE_SPREADS
  - says: The strength cards need a month with a number of weighted sets.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/insights/strength.rs#MIN_SETS
  - says: The sheet for a section card shows its ranking terms.
    proof: src/features/insights/lib/aboutCopy.ts
---

Insights è una lista breve. Veloq guarda nella tua libreria cose che valga la pena dire, scarta quelle ormai vecchie o poco sostenute, classifica ciò che resta e mostra le migliori. Sono tutte regole nel motore dell'app, applicate ai tuoi dati. Non c'è nessun modello e nulla lascia il telefono.

{{diagram insight-is-chosen}}

## I filtri

Una carta deve superare due controlli prima di ricevere un punteggio.

**Abbastanza recente.** L'evento dietro una carta deve essere successo da poco. La finestra di una carta è di {{fact insights.asked.activeWindowDays}} giorni, a meno che ne abbia una sua:

| Carta                    | Finestra                                                                          |
| ------------------------ | --------------------------------------------------------------------------------- |
| Un record recente su una sezione | Gli ultimi {{fact insights.recentPrWindowDays}} giorni                    |
| Una sezione che è cambiata | Gli ultimi {{fact insights.sectionChangeWindowDays}} giorni             |
| Una settimana contro la scorsa | Questa settimana                                                    |
| Un record che potresti battere | La fitness ha superato il guadagno negli ultimi {{fact insights.staleCrossingWindowDays}} giorni |

Un record che potresti battere viene proposto quando la tua fitness è appena salita del {{fact insights.staleMinGainPercent}} % sopra il livello del giorno in cui hai fatto il record, e {{fact insights.staleCrossingWindowDays}} giorni fa non era così in alto. Il record ha al massimo {{fact insights.staleRecordMaxAgeDays}} giorni, la sezione è stata fatta l'ultima volta almeno {{fact insights.staleThresholdDays}} giorni fa, e l'ultima lettura di eFTP o velocità critica è entro {{fact insights.staleCrossingWindowDays}} giorni. Una fitness che si è assestata sopra un vecchio record da molto tempo non viene proposta.

**Ripetuto abbastanza.** Un andamento ha bisogno di abbastanza sforzi alle spalle per essere un andamento. Un andamento della frequenza cardiaca a passo confrontabile prende uno sforzo da ogni attività su una sezione, e confronta le tue ultime {{fact insights.efficiencyRecentBlock}} attività lì con fino a {{fact insights.efficiencyBaselineBlock}} precedenti, nessuna più vecchia di {{fact insights.efficiencyOldestDays}} giorni. Servono {{fact insights.efficiencyComparisonActivities}} attività prima che dia una direzione, e con meno attività di quante ne tengano i due blocchi, i blocchi sono più piccoli. La pagina di una sezione disegna invece l'intervallo che scegli. Un record che potresti battere richiede almeno {{fact insights.staleMinTraversals}} passaggi passati, e un record recente su una sezione almeno {{fact insights.recentPrMinOutings}} uscite sulla sezione.

## Il punteggio

Ogni carta che passa riceve un punteggio. I termini si sommano, e il più grande è la priorità della carta stessa:

| Termine           | Cosa dà                                                                                                              |
| ----------------- | -------------------------------------------------------------------------------------------------------------------- |
| Priorità          | {{fact insights.priorityStep}} per ogni gradino in cui la priorità della carta sta sotto il sei, così la priorità più alta ottiene di più |
| Confidenza        | Fino a {{fact insights.confidenceWeight}}, in proporzione agli sforzi dietro la carta                                |
| Tipo di carta     | Una base per il tipo, più alta per un record su una sezione e un andamento della frequenza cardiaca, più bassa per una settimana contro la scorsa |
| Specificità       | Di più quando la carta nomina un numero, un luogo e una data diversa da adesso, in qualunque lingua sia letta        |
| Contro te stesso  | {{fact insights.temporalSelfBonus}} per una carta che ti confronta con il tuo passato                                |
| Segnale           | Il massimo quando il movimento sta tra metà e due deviazioni standard della tua variabilità, meno sopra, niente sotto |
| Rilevanza della sezione | Fino a {{fact insights.rankingWeight}}, per una carta su una sezione che il motore valuta molto                |

La confidenza è il numero di sforzi diviso per il numero a cui quel tipo di carta è sicura al massimo, fermata a uno. Quel numero cambia da tipo a tipo, quindi un andamento su due sforzi si classifica sotto lo stesso andamento su dieci. Una carta che non ha sforzi da contare, come una sezione ridisegnata, non prende nessuna confidenza e si classifica su priorità e tipo.

### Rilevanza della sezione

La rilevanza di una sezione mescola quattro cose. La freschezza conta di più: cala con i giorni dall'ultima volta che hai percorso la sezione, con una costante di tempo di circa sei mesi. Il miglioramento viene dopo: la mediana dei tuoi ultimi tre sforzi contro i tre precedenti, senza contarne nessuno più vecchio di {{fact routes.trendReachDays}} giorni rispetto all'ultimo, e la scheda nomina il mese a cui risale il confronto. L'insolito è quanto il tuo ultimo sforzo si discosta dal tuo solito, e il coinvolgimento è quanto spesso percorri la sezione rispetto a quella che percorri di più. La scheda di una carta di sezione li elenca sotto **{{label insights.ranking.title}}**: {{label insights.ranking.recency.label}}, {{label insights.ranking.improvement.label}}, {{label insights.ranking.anomaly.label}} e {{label insights.ranking.engagement.label}}.

## Cosa si tiene

La lista tiene al massimo {{fact insights.maxTotal}} carte. Di un tipo se ne tengono al massimo {{fact insights.maxPerCategory}}, con posto per un terzo record su una sezione. In tutto compaiono al massimo {{fact insights.sectionStories}} storie di sezioni, e una storia su una sezione che un record recente o una storia più forte già copre viene lasciata fuori. Se un tipo ha un calo nei suoi posti e un miglioramento in attesa fuori, il miglioramento prende il posto del calo.

## Vedere cosa è stato lasciato fuori

Dopo ogni sincronizzazione Veloq conserva quali carte la lista ha mostrato e quali ha lasciato fuori, e la regola che ha lasciato fuori ciascuna. Una carta lasciata fuori compare nel **{{label backgroundJobs.log.title}}** con la regola accanto. Le carte mostrate sono elencate quando accendi le voci silenziose. Un back-up porta queste righe e l'uscita dall'account le cancella.

## Quando compare una carta

Alcuni inneschi sono semplici soglie:

- Traguardo di fitness: la tua FTP stimata sale di {{fact insights.ftpRiseWatts}} watt o scende di {{fact insights.ftpFallWatts}} rispetto a una lettura di 30-112 giorni prima. La carta è datata dal giorno in cui la lettura ha superato la soglia e se ne va dopo 28 giorni. Per corsa e nuoto conta qualsiasi guadagno oltre la banda morta del passo, o un calo del {{fact insights.paceFallPercent}} per cento.
- Record su una sezione: un nuovo migliore su una sezione. La riga dice su quanti sforzi è il più veloce, e nomina mese e anno del migliore che ha battuto quando risale a più di un anno fa. Un record di percorso richiede tre tentativi.
- Settimana contro la scorsa: il cambiamento raggiunge il {{fact insights.volumeChangePercent}} per cento.
- Andamento della frequenza cardiaca: serve un cambiamento di più di {{fact insights.efficiencyMargins}} volte il suo intervallo al 95 per cento, di più del {{fact insights.efficiencyChangePercent}} per cento della tua frequenza cardiaca media, e di almeno {{fact insights.efficiencyMinHrChangeBpm}} bpm una volta arrotondato. Conta come nuovo solo quando un'attività è arrivata sulla sezione negli ultimi {{fact insights.efficiencyNewClaimDays}} giorni e lo stesso cambiamento non c'era già {{fact insights.efficiencyNewClaimDays}} giorni prima. Gli andamenti della frequenza cardiaca sono ordinati per la forza delle prove, in qualunque direzione puntino.
- Variabilità della frequenza cardiaca: letta sugli ultimi {{fact insights.hrvWindowDays}} giorni, e dice sempre qualcosa, anche che non c'è un cambiamento chiaro.
- Forza: un mese con almeno {{fact insights.strengthMinSets}} serie con carico. [Cifre della forza](../strength-figures/) spiega come si legge un equilibrio o una progressione.

La scheda di ogni carta ha **{{label insights.howCalculated}}**, che dà il metodo dietro quella carta.

{{walk insight-sheet}}
