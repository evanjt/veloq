---
title: La scheda Insights
description: Cosa sono le carte di Insights, perché proprio queste e non altre, e cosa fare quando una ti sorprende.
sidebar:
  order: 8
translatedFrom: bb29320ce4a9f231a0fcaa0c52ca3583d56fb853
claims:
  - says: Insights are chosen by rules in the app from your own library, with no model and no server.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/insights/rank.rs#rank
  - says: The Insights tab has an About insights button whose text changes with the sub-tab.
    proof: src/features/insights/lib/aboutCopy.ts
  - says: The total and the number per kind of card are capped.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/insights/rank.rs#MAX_TOTAL
  - says: A card for a fitness milestone compares the latest estimated FTP with a reading 30 to 112 days earlier, is dated by the day the reading cleared its threshold, and leaves after 28 days.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/derivations/pooled/trends.rs#INSIGHT_STEP_LIFE_DAYS
  - says: A route record needs three attempts.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/records.rs#MIN_ROUTE_RECORD_ATTEMPTS
  - says: Given enough readings, a heart rate variability card is always shown, including when the week shows no clear change.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness.rs#HRV_WORTHWHILE_SPREADS
  - says: Heart rate at a matched pace compares your most recent activities on a section with the ones before them, and needs a number of activities before it gives a direction.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/derivations.rs#EFFICIENCY_COMPARISON_MIN
  - says: The sheet for a section card shows its ranking terms.
    proof: src/features/insights/lib/aboutCopy.ts
---

**{{label insights.title}}** è un breve elenco di cose che vale la pena sapere sul tuo allenamento di questa settimana. Non è un feed. Le carte sono poche, e ognuna dice cosa ha visto e mostra come ci è arrivata.

{{walk tab-insights}}

Tutto ciò che c'è è calcolato con regole fisse sul tuo telefono. Nessun modello che tira a indovinare e nessun server che ti guarda. Una regola scatta o non scatta.

## In cima

La testa dell'elenco mostra l'allenamento pianificato di oggi, o di domani se oggi non ne ha, e le tue righe di piano per la giornata. Sotto l'allenamento conta anche i record di sezione che hai fatto questa settimana. La tua forma e la sua zona sono nella pagina Fitness e nel Feed. Un piccolo badge **{{label insights.beta}}** nell'angolo c'è ancora sulla scheda, perché le carte sono ancora in messa a punto.

## Le carte

Ne vedrai alcune, a seconda di cosa hai fatto:

- **Un record di sezione:** un nuovo primato su una sezione che hai fatto in bici o di corsa almeno tre volte. La riga dice di quanti sforzi è il più veloce, e nomina mese e anno del primato battuto quando era stato fatto più di un anno fa. Anche un record di percorso richiede tre tentativi.
- **Frequenza cardiaca a passo abbinato:** su una sezione che fai spesso, se la tua frequenza cardiaca per lo stesso sforzo si è mossa, dalle tue ultime attività lì rispetto a quelle prima. La carta dice quali attività ha confrontato. Ha bisogno di una buona serie di attività prima di dire in che direzione, e non dice niente quando il cambiamento è piccolo.
- **La forma è salita dal tuo record:** un record che hai fatto tempo fa, in un giorno in cui eri meno in forma di oggi.
- **Una pietra miliare di forma:** la tua FTP stimata, o la tua velocità critica, si è mossa abbastanza da meritare una menzione, rispetto a una lettura di 30 fino a 112 giorni prima. La carta porta la data del giorno in cui la lettura ha superato la soglia e scompare dopo 28 giorni.
- **HRV:** come sta questa settimana rispetto alla scorsa. Quando ci sono abbastanza letture nella settimana, questa carta dà sempre una risposta, e "nessun cambiamento chiaro" è una risposta onesta.
- **Questa settimana contro la scorsa:** quando la differenza è abbastanza grande da contare.
- **Una tendenza di sezione o una carta di percorso:** stai diventando più veloce o più lento su un tratto in cui continui a tornare.
- **Una sezione cambiata:** il rilevatore ha ritagliato di nuovo, diviso, unito, sciolto o sostituito una delle tue sezioni nelle ultime due settimane, oppure un percorso si è fuso o sciolto. La carta dice cosa si è mosso e, quando lo sa, perché, e apre quella voce nella storia. I piccoli ritagli e le prime rilevazioni restano fuori.
- **Equilibrio e progressione della forza:** vedi [Forza e mappa dei muscoli](../strength-and-the-muscle-map/).

## Perché proprio queste

Non ogni carta che scatta viene mostrata. Ciascuna riceve un punteggio in base a quanto è recente, a quanti sforzi ci sono dietro, a se nomina un numero, un luogo e una data, e a se ti confronta con te stesso. Vincono le migliori poche, e nessun tipo riempie l'elenco. Un giorno senza niente da dire mostra poche carte. È voluto.

Tocca una carta per il dato, la sua storia e i dati che la sostengono. **{{label insights.howCalculated}}** mostra il metodo, e una carta di sezione mostra anche i suoi termini di classifica, come **{{label insights.ranking.recency.label}}** e **{{label insights.ranking.improvement.label}}**. **{{label insights.aboutTitle}}** nell'intestazione spiega la scheda in cui ti trovi.

## Quattro sotto-schede

**{{label insights.title}}** condivide la scheda con **{{label insights.strength}}** (quando la tua libreria contiene lavoro di forza), **{{label trainingScreen.routes}}** e **{{label trainingScreen.sections}}** (finché l'abbinamento dei percorsi è attivo).

[Come vengono scelti gli insight](../advanced/how-insights-are-chosen/) dà il punteggio.
