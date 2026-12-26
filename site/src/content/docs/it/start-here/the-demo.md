---
title: La demo
description: Una libreria di esempio per dare un'occhiata prima di accedere a qualsiasi cosa, e come uscirne.
sidebar:
  order: 3
translatedFrom: 14ad99d269392653f74c420578ae50c2167b2ff9
claims:
  - says: The demo is seeded from sample activities bundled in the app, with no credential and no network to a provider.
    proof: src/shared/app/seedDemoEngine.ts
  - says: Nothing from the demo is kept, and leaving it returns you to the sign-in screen.
    proof: src/features/settings/components/DemoLeaveSection.tsx
  - says: The demo never uploads.
    proof: src/shared/app/source/writeBack.ts
  - says: The demo sends no notifications.
    proof: src/shared/app/source/sessionNotify.ts
  - says: Starting the demo over a library that holds real activities asks first, because it deletes that library.
    proof: src/features/auth/lib/accountChange.ts
---

Non sei pronto a consegnare un login o una pila di file? **{{label login.tryDemo}}** apre una libreria di attività di esempio, con mappe, grafici, cifre di fitness e un calendario pianificato già pieni, così le schermate hanno qualcosa da mostrare.

Le sue attività sono dati di esempio inclusi nell'app, non provengono da nessun account. Sono datate rispetto a oggi, quindi il feed sembra recente ogni volta che lo apri.

## Cos'è la demo, e cosa non è

È un modo per vedere l'app. Non usa nessun account e non parla con nessun fornitore. Non carica mai nulla e non manda notifiche. Non viene conservato nulla: chiudere l'app la termina.

Non è uno spazio di prova per i tuoi dati. Se hai già sul telefono una libreria con attività vere, avviare la demo chiede prima conferma, perché sostituisce quella libreria. Se dici di no, non cambia nulla.

Mentre è in corso, un banner **{{label demo.banner}}** la segnala, con un pulsante **{{label settings.leaveDemo}}** per quando sei pronto.

## Uscire

Apri **{{label settings.account}}**, la riga in alto della scheda Settings. L'ultima scheda di quella pagina è **{{label settings.leaveDemo}}**. Chiede una volta, poi ti riporta alla schermata di accesso.

{{walk settings-account-leave-demo}}

Da lì funziona [qualsiasi via d'ingresso](../ways-in/). Accedendo sopra la demo, le attività di esempio vengono cancellate senza fanfare.
