---
title: Dare la tua libreria a un agente
description: Cosa serve veloq agent a un agente AI, le otto letture che offre e dove vanno a finire i dati che un agente legge.
sidebar:
  order: 3
translatedFrom: 5c7a57acb6385ccb9301561f52df9b4e1f7e81f9
claims:
  - says: veloq agent is a Model Context Protocol server on standard input and output, and it only reads.
    proof: modules/veloqrs/rust/veloq-cli/src/agent.rs
  - says: The server speaks the protocol version 2024-11-05.
    proof: modules/veloqrs/rust/veloq-link-client/src/mcp.rs
  - says: The server offers eight tools, library, activities, activity, activity_detail, this_week, daily_load, wellness and best_efforts.
    proof: modules/veloqrs/rust/veloq-link-client/src/tools.rs
  - says: The activities tool returns at most twenty activities.
    proof: modules/veloqrs/rust/veloq-link-client/src/tools.rs#MAX_ACTIVITIES
  - says: The daily_load tool takes 1 to 365 days.
    proof: modules/veloqrs/rust/veloq-link-client/src/tools.rs
  - says: The agent asks the phone to let it read alone, and it refuses to serve a pairing that holds more.
    proof: modules/veloqrs/rust/veloq-cli/src/link.rs#load_agent
  - says: The agent names itself to the phone as veloq agent on this computer.
    proof: modules/veloqrs/rust/veloq-cli/src/link.rs#AGENT_PRODUCT
  - says: The agent keeps its pairing in agent-pairing.json, beside the command's pairing.
    proof: modules/veloqrs/rust/veloq-cli/src/link.rs#agent_path
---

`veloq agent` serve la tua libreria a un agente AI come server Model Context Protocol. L'agente lo avvia come sottoprocesso e ci parla tramite standard input e output. Il server chiede al telefono ogni risposta e legge soltanto.

Prima abbina l'agente con `veloq agent --pair`. Mostra un codice QR, come fa `veloq pair`, e chiede al telefono il solo permesso di lettura. L'abbinamento dell'agente è tenuto separato da quello del comando, quindi il telefono li elenca a parte. Il server usa quell'abbinamento, e il telefono deve essere aperto perché risponda.

## Cosa offre

| Strumento | Cosa restituisce |
|---|---|
| `library` | Cosa contiene la libreria |
| `activities` | Un elenco, al massimo {{fact agent.activities}} uscite |
| `activity` | Un'uscita |
| `activity_detail` | Il dettaglio di un'uscita |
| `this_week` | I numeri di questa settimana |
| `daily_load` | Il carico di ogni giorno, da 1 a 365 giorni |
| `wellness` | I valori di benessere |
| `best_efforts` | I migliori sforzi |

Il server parla la versione 2024-11-05 del protocollo. Non ha nessuno strumento che modifichi la libreria, quindi un agente non può modificare, importare o eliminare tramite lui.

## Cosa lo limita

Il limite è il telefono. Concede all'agente la sola lettura, quindi rifiuta qualsiasi scrittura che arrivi dall'abbinamento dell'agente. Il server rifiuta anche di avviarsi su un abbinamento che permette più della lettura.

Un agente che può eseguire comandi può eseguire `veloq` con un altro abbinamento conservato sullo stesso computer. Il telefono vede quelle richieste come provenienti da quell'abbinamento, non dall'agente. Dai una shell a un agente solo su un computer dove ogni abbinamento conservato è uno che ti fidi a fargli usare.

## Dove vanno le risposte

Quello che l'agente legge va dovunque quell'agente lo mandi. Se l'agente gira su un servizio, ciò che legge dalla tua libreria viene inviato a quel servizio. Il telefono non può vedere cosa succede a una risposta dopo che è uscita. Collega un agente tenendolo a mente, e rimuovi il collegamento sotto **{{label remoteLink.title}}** quando hai finito.

Il telefono elenca l'agente come veloq agent on this computer, a parte dal comando. Sotto **{{label remoteLink.title}}** puoi rimuoverlo da solo.
