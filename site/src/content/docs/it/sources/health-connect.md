---
title: Health Connect
description: Portare allenamenti e dati di benessere dalle app di un telefono Android tramite Health Connect.
sidebar:
  order: 5
translatedFrom: 0824fc0c0f65880eb2a9f2b6297346ee99cad2bd
claims:
  - says: Health Connect brings activities and wellness from apps on the phone.
    proof: src/features/settings/components/AddSourceSheet.tsx#DETAIL_KEY
  - says: Health Connect shares the last 30 days with Veloq unless past data is allowed, and the source's page says so.
    proof: src/i18n/locales/en-GB.json#historyLimit
  - says: The history grant is changed in the phone's settings, and Veloq reads it again when you return to the app.
    proof: src/features/settings/components/SourcesList.tsx#healthConnectHistoryHeld
  - says: Veloq declares read permissions for Health Connect and no write.
    proof: src/features/health/index.ts
  - says: Deleting a workout in the health app removes it from Veloq unless you have added to it.
    proof: src/i18n/locales/en-GB.json#healthDeleteRemoves
  - says: Health Connect is ranked among the wellness sources after intervals.icu and Garmin, and before Apple Health.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness_resolve.rs#PRECEDENCE
---

Su Android, Health Connect è il posto dove le app sul telefono mettono i loro allenamenti e i dati giornalieri. Veloq legge da lì come da un'unica fonte, quindi un'attività registrata da un'app dell'orologio o da un'app di ciclismo può arrivare nella libreria senza un account.

## Aggiungerlo

Aggiungi Health Connect dall'elenco **{{label sources.title}}** nella pagina del tuo account, con **{{label feed.emptyLibrary.addSource}}**. Veloq chiede prima se copie sigillate dei suoi dati possono andare nella tua archiviazione di back-up, poi Android chiede quali tipi di dati condividere. Se l'accesso non viene dato, la pagina della fonte lo dice e ti indirizza alle impostazioni del telefono. Veloq legge soltanto e non dichiara nessuna scrittura.

{{gallery sources-screen held}}

## Trenta giorni, a meno che tu ne permetta di più

Per impostazione predefinita Health Connect condivide gli ultimi 30 giorni. La pagina della fonte lo dice finché è quello il limite. Consenti i dati passati nelle impostazioni del telefono e torna in Veloq, che rilegge il permesso, e la storia più vecchia entra.

## Ogni lettura è un lavoro

Finché Health Connect è collegato, l'elenco dei lavori sotto Sync and downloads ha una riga chiamata Reading your health data. Ogni lettura è un'esecuzione nella sua cronologia, con quante attività ha aggiunto, cambiato o rimosso. Se la parte di benessere di una lettura fallisce dopo che gli allenamenti sono arrivati, l'esecuzione finisce come parzialmente riuscita con il suo motivo, e la pagina della fonte mostra lo stesso motivo.

## Eliminare un allenamento

Se elimini un allenamento nell'app salute, sparisce anche da Veloq, a meno che tu non ci abbia aggiunto qualcosa. Rimuovere la fonte è diverso: ogni allenamento resta.

## Con altre fonti

I dati di benessere di un giorno possono venire da Health Connect quando intervals.icu e Garmin non ne hanno, e prima di Apple Health e dei file. Vedi [quale dato vince](../advanced/which-figure-wins/) e [rimuovere una fonte](../removing-a-source/).
