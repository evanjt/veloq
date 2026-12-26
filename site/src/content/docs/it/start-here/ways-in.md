---
title: Vie d'ingresso
description: Ogni modo per portare le tue attività in Veloq, e cosa dà ciascuno.
sidebar:
  order: 2
translatedFrom: fb7bf0d474c955f6b7dcf59472edf68f25cf8281
claims:
  - says: The first screen offers the demo, recording on the phone, intervals.icu, a Garmin key, starting without an account and, on a phone with one, the health store, and under "Other ways in" a restore, connecting both, importing from a computer, signing up and an API key.
    proof: src/features/auth/screens/LoginScreen.tsx
  - says: Setting up both signs in with intervals.icu first and then opens a sheet for the Garmin key, which can be skipped, and the key is added beside the intervals.icu sign-in.
    proof: src/features/auth/components/GarminSetupHost.tsx
  - says: Starting without an account opens a library filled from files, and wipes nothing already on the phone.
    proof: src/shared/app/AuthStore.ts#enterFilesMode
  - says: An API key is checked with intervals.icu before it is kept.
    proof: src/features/auth/hooks/useApiKeyLogin.ts
  - says: Signing in with intervals.icu asks for read access to activities, wellness, the calendar and settings, and asks for write access to activities when the first recording wants to upload.
    proof: src/features/auth/constants.ts
  - says: Signing in to an account over a library with the same identity adopts it, and signing out keeps the library on the phone.
    proof: src/features/auth/lib/accountChange.ts
  - says: Import takes FIT, GPX and TCX files, each also gzipped, and skips files already in the library.
    proof: modules/veloqrs/rust/veloq-import/src/walk.rs
  - says: Inside a folder or an archive, import opens zip, 7z and tar archives and gzip, bzip2, xz and Zstandard files, nested in each other, and knows each by its first bytes when its name is wrong.
    proof: modules/veloqrs/rust/veloq-import/src/walk.rs#READABLE
  - says: One pick takes files and archives together, and the picker, a file shared or opened into the app, and Connect all offer what the import reads from the same table.
    proof: src/shared/native/readable.ts
---

La prima schermata apre con **{{label login.tryDemo}}**, una libreria di esempio che non conserva nulla, poi offre diverse porte. Portano tutte allo stesso posto, una libreria sul tuo telefono, e si differenziano per ciò che la tiene rifornita. Puoi aggiungere altre fonti più tardi, quindi la prima scelta non è un matrimonio.

## Le partenze

**{{label login.startRecord}}** apre una libreria vuota sulla schermata di registrazione. Non ha bisogno di account e tiene ogni registrazione sul telefono.

**{{label login.loginWithIntervals}}** è quella con più dentro. Le nuove attività arrivano da sole, con i tuoi dati di benessere, il calendario pianificato e i numeri propri di intervals.icu. Veloq chiede accesso in lettura alle tue attività, al benessere, al calendario e alle impostazioni, e chiede l'accesso in scrittura solo quando la prima registrazione vuole caricarsi. Lo scambio del codice passa da `auth.veloq.fit`, un piccolo relay che custodisce il segreto dell'app e nessun tuo dato. Serve una rete. Ancora senza account? **{{label login.createAccount}}** apre la pagina di registrazione di intervals.icu.

**{{label login.startWithoutAccount}}** è quella senza niente a cui iscriversi. Apre una libreria vuota e ti porta all'importazione dei file, così porti dentro ciò che hai già. Da lì tutto sul telefono funziona: sezioni, percorsi, forma, back-up e registrazione. Rinunci all'arrivo automatico delle nuove attività, perché niente alimenta la libreria.

**{{label login.startGarmin}}** apre un foglio che ti porta alla pagina delle chiavi di Garmin, poi prende la chiave che incolli. Non serve nessun account intervals.icu: Garmin invia le tue attività e il benessere, e Veloq controlla le novità quando l'app si apre.

Sotto ogni pulsante la schermata elenca cosa porta quella partenza e quando avvisa, così scegli con i pro e i contro davanti. Veloq non ha un account suo: puoi aggiungere o rimuovere qualsiasi fonte più tardi, e la tua libreria resta.

La partenza con l'archivio salute compare su un telefono che ne ha uno. Apre la libreria e poi chiede l'accesso a quell'archivio.

## Garmin e intervals.icu insieme

**{{label login.startBoth}}** accede con intervals.icu, poi apre il foglio della chiave Garmin. La chiave viene aggiunta accanto all'accesso con intervals.icu e non lo sostituisce mai, quindi gli avvisi push e il calendario di intervals.icu restano attivi. **{{label login.garminSheetSkip}}** lascia Garmin per dopo, e il connettore Garmin in Sources lo aggiunge quando vuoi.

| Dati | intervals.icu | Chiave Garmin | Entrambi |
| --- | --- | --- | --- |
| Attività | {{label login.compareKindActivities}} | {{label login.compareKindActivities}} | {{label login.compareKindActivities}} |
| Benessere | {{label login.compareKindWellness}} | {{label login.compareKindWellness}} | {{label login.compareKindWellness}} |
| Calendario | {{label login.compareKindCalendar}} | nessuno | {{label login.compareKindCalendar}} |
| Avvisi | {{label login.compareNotifyPush}} | {{label login.compareNotifyOnOpen}} | {{label login.compareNotifyPush}} |

## Portare dentro i file

Iniziare senza account porta a **{{label importCollection.title}}**, che raggiungi anche dalle Impostazioni, sotto **{{label settings.groupKeeps}}**.

{{walk settings-import}}

Accetta file FIT, GPX e TCX, anche compressi con gzip, e archivi di questi, tutto in una sola scelta, oppure un'intera cartella. Dentro una cartella o un archivio apre archivi zip, 7z e tar e file gzip, bzip2, xz e Zstandard, anche annidati uno nell'altro, e si fida di ciò che un file contiene quando il nome sbaglia. I file già nella libreria vengono saltati. Veloq legge anche le esportazioni di interi account. Un file condiviso con Veloq o aperto in essa da un'altra app segue la stessa strada, in qualunque archivio arrivi.

## Da un computer

**{{label login.importFromComputer}}**, sotto **{{label login.otherWays}}**, parte anch'essa senza account, ma apre **{{label remoteLink.title}}**: un modo per collegare il browser di un computer al telefono e mandare attività dall'altra parte. La pagina dedicata è in [Connect](../../connect/).

{{walk settings-linked-devices}}

## Altri modi per accedere

Sotto **{{label login.otherWays}}** stanno il ripristino e la chiave, accanto a **{{label login.startBoth}}**, all'importazione da computer e a **{{label login.createAccount}}**:

{{walk sign-in-other-ways}}

- **{{label backup.restoreFromBackup}}** riporta una libreria da un back-up di Veloq. Vedi [back-up e privacy](../../data/).
- **{{label login.useApiKey}}** accede a intervals.icu con una chiave che copi dalle sue impostazioni sviluppatore. Veloq la controlla con intervals.icu prima di tenerla. È la via quando OAuth non funziona, con un costo: niente notifiche push.

Un telefono senza archivio salute non ha la partenza dall'archivio salute. Aggiungi Health Connect o Apple Health dopo da **{{label settings.account}}**.

## Hai già una libreria?

Uscire dall'account tiene la libreria sul telefono, e rientrare con lo stesso account la riprende da dove era.
