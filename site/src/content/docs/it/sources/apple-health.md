---
title: Apple Health
description: Portare dentro gli allenamenti e, se vuoi, il benessere da Apple Health su un iPhone.
sidebar:
  order: 4
translatedFrom: 0930c6de87fdc0b74373a74c50868d05d064184a
claims:
  - says: Apple Health brings activities and wellness from the health store on the phone.
    proof: src/features/settings/components/AddSourceSheet.tsx#DETAIL_KEY
  - says: Veloq reads from Apple Health and writes nothing to it.
    proof: src/features/health/lib/appleHealthAvailable.ts
  - says: Wellness from Apple Health is a switch of its own, which reads resting heart rate, HRV, sleep, body weight and steps into your wellness days.
    proof: src/i18n/locales/en-GB.json#wellnessDescription
  - says: Deleting a workout in the health app removes it from Veloq unless you have added to it.
    proof: src/i18n/locales/en-GB.json#healthDeleteRemoves
  - says: Adding Apple Health asks first whether sealed copies of its data may go to the backup storage you chose.
    proof: src/features/settings/lib/autobackup/healthNotice.ts
  - says: Apple Health is ranked among the wellness sources after intervals.icu, Garmin and Health Connect.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness_resolve.rs#PRECEDENCE
---

Su un iPhone, Apple Health è una fonte a sé. Contiene gli allenamenti del tuo orologio e di altre app, e Veloq li legge nella libreria con i loro percorsi, frequenza cardiaca, potenza, cadenza, velocità e distanza.

## Aggiungerlo

Aggiungi Apple Health dall'elenco **{{label sources.title}}** nella pagina del tuo account, con **{{label feed.emptyLibrary.addSource}}**. Veloq chiede prima di chiedere al telefono: copie sigillate dei tuoi dati di Apple Health possono andare nell'archivio di back-up che hai scelto, e lì nulla si può leggere senza la tua chiave di back-up. Poi il telefono chiede quali tipi di dati condividere. Puoi consentirne meno, e Veloq legge solo ciò che consenti.

{{gallery sources-screen held}}

## Il benessere è un secondo interruttore

Gli allenamenti arrivano con la fonte. Il benessere, cioè frequenza cardiaca a riposo, HRV, sonno, peso e passi, è un interruttore nella pagina della fonte, perché molte persone li ricevono già da Garmin o intervals.icu. Se è attivo, Apple Health è una delle fonti da cui un giorno di benessere può prendere una cifra, in classifica dopo intervals.icu, Garmin e Health Connect. [Quale cifra vince](../advanced/which-figure-wins/) ha l'ordine.

## Ogni lettura è un lavoro

Finché Apple Health è collegato, l'elenco dei lavori sotto Sync and downloads ha una riga chiamata Reading your health data. Ogni lettura è un'esecuzione nella sua cronologia, con quante attività ha aggiunto, cambiato o rimosso. Se la parte di benessere di una lettura fallisce dopo che gli allenamenti sono arrivati, l'esecuzione finisce come parzialmente riuscita con il suo motivo, e la pagina della fonte mostra lo stesso motivo.

## Cancellare un allenamento

Veloq legge e non riscrive nulla. Se cancelli un allenamento nell'app Salute, sparisce anche da Veloq, a meno che tu non ci abbia aggiunto qualcosa. Rimuovere la fonte è diverso: ogni allenamento resta.

Vedi [rimuovere una fonte](../removing-a-source/).
