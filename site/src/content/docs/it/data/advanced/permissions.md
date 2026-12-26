---
title: Permessi
description: Ogni permesso che Veloq chiede al telefono, quando lo chiede, e cosa fa senza ciascuno.
sidebar:
  order: 4
translatedFrom: cb12437316414079ad3f8146a965fc3b4d644c1f
claims:
  - says: Veloq installs on iOS and Android versions from a floor set in the build.
    proof: app.json#deploymentTarget
  - says: The iPhone prompts say why each permission is asked, and the camera, local network, Face ID and Bluetooth reasons are the app's own words.
    proof: src/plugins/nativeStrings.js#INFO_PLIST_STRINGS
  - says: The Android build declares location, a location foreground service, network state, notifications, vibration and Health Connect reads, and blocks audio recording, drawing over other apps and the old storage permissions.
    proof: app.json#blockedPermissions
  - says: Calendar writing and activity writing on intervals.icu are asked together, on the Keep my plan in step switch's own tap, and sign-in asks for read access only.
    proof: src/features/settings/components/PlanExchangeGroup.tsx
  - says: Android 12 and later scan for Bluetooth sensors with no location grant, and the older Bluetooth permissions stop at Android 11.
    proof: src/plugins/with-android-bluetooth.js#configureManifest
  - says: The Always location prompt is asked once, on iPhone only, after an activity started from a quick-start surface is running.
    proof: src/features/recording/hooks/useAlwaysLocationPrompt.ts#useAlwaysLocationPrompt
  - says: An Android recording is a foreground service on the foreground grant alone, with no background location.
    proof: src/features/recording/hooks/useAlwaysLocationPrompt.ts
  - says: Health Connect reads are the twelve permissions the manifest declares.
    proof: src/plugins/with-android-health-connect.js
  - says: The Apple Health entitlement is read only.
    proof: src/plugins/with-ios-health.js
  - says: The camera scans the QR code of a Nextcloud app password and a link code.
    proof: src/features/settings/components/LinkedDevices.tsx#QrScanner
  - says: Face ID, Touch ID, a fingerprint or the phone's PIN is asked before the recovery key is shown, and to open Veloq when App lock is on.
    proof: src/shared/app/deviceAuthentication.ts
---

Veloq chiede un permesso nel momento in cui una funzione ne ha bisogno e non all'avvio, e funziona senza quelli che rifiuti, tranne dove la tabella dice cosa si ferma.

Veloq funziona su {{fact os.iosMin}} e successivi su iPhone, e su Android {{fact os.androidMin}} e successivi.

| Permesso | iPhone | Android | Chiesto quando |
|---|---|---|---|
| Posizione | Durante l'uso dell'app. Sempre viene chiesto una volta, per avviare da Siri, dal Centro di Controllo o da un widget | Durante l'uso dell'app | Avvii una registrazione, o chiedi la tua posizione su una mappa |
| Bluetooth | Sì | Scansione e connessione | Abbini un sensore |
| Fotocamera | Sì | Sì | Scansioni una password per app di Nextcloud, o il codice di un computer che colleghi |
| Notifiche | Sì | Sì | Accendi le notifiche |
| Salute | Apple Health, sola lettura | Health Connect, sola lettura | La aggiungi come fonte |
| Rete locale | Sì | Non chiesto | Un computer sulla tua rete trova il tuo telefono per collegarsi |
| Face ID, impronta o PIN | Face ID o Touch ID, altrimenti il codice | Impronta o PIN | Mostri la chiave di recupero, o apri Veloq con il blocco app attivo. Non viene chiesto niente su un telefono senza blocco |

Un iPhone recente può anche richiedere Face ID per qualsiasi app dalla schermata Home. È il blocco del telefono stesso ed è separato dal [blocco app](../../../backup-and-privacy/app-lock/) di Veloq.

## intervals.icu

Questo è il permesso sul tuo account intervals.icu, non sul telefono. L'accesso con OAuth chiede la lettura di attività, benessere, calendario e impostazioni, e nient'altro.

| Permesso | Quando viene chiesto | A cosa serve |
|---|---|---|
| Scrittura delle attività | La tua prima registrazione, o l'interruttore qui sotto | Caricare una registrazione e inviare gli abbinamenti |
| Scrittura del calendario | Accendendo **{{label planExchange.switch}}** | Inviare le voci e le modifiche del tuo piano |

I due si chiedono insieme, su un'unica pagina, con il tocco dell'interruttore stesso. Rifiutare la scrittura del calendario lascia l'interruttore spento. Rifiutare la scrittura delle attività invia le voci e tiene gli abbinamenti in Veloq. Una chiave API personale li ha già entrambi e non mostra nessuna pagina. Vedi [scambiare i piani](../../../sources/exchanging-plans/).

## Posizione

La registrazione la usa per disegnare il tuo tracciato, e le mappe per mostrare dove sei. Su un iPhone, **Sempre** è facoltativo e viene chiesto una volta, dopo che un'attività avviata da una superficie di avvio rapido è in corso. Se rifiuti, ogni attività avviata nell'app registra comunque con il permesso Durante l'uso.

Android non ha posizione in background in Veloq. Una registrazione è un servizio in primo piano che mostra una notifica finché l'attività è in corso, e funziona con il solo permesso in primo piano.

## Bluetooth

Veloq si connette a sensori di frequenza cardiaca, potenza e cadenza. Su Android 12 e successivi, la scansione non richiede il permesso di posizione. Su Android 11 e precedenti, Veloq usa i vecchi permessi Bluetooth, che dichiara solo per quelle versioni, e valgono le regole di Android per loro. Un telefono senza hardware Bluetooth fa girare Veloq lo stesso, e la schermata dei sensori lo dice.

## Fotocamera

Per due codici: il codice QR di una password per app di Nextcloud, quando imposti un back-up WebDAV, e il codice di un computer quando lo colleghi. Non registra audio.

## Salute

Su un iPhone Veloq legge gli allenamenti da Apple Health, con i loro percorsi, frequenza cardiaca, potenza, cadenza, velocità e distanza, e con il benessere attivo, frequenza cardiaca a riposo, variabilità della frequenza cardiaca, sonno, peso e passi. Su Android, Health Connect dà lo stesso tramite i permessi di lettura che Veloq dichiara: esercizio e suoi percorsi, frequenza cardiaca, potenza, velocità, distanza, dislivello positivo, frequenza cardiaca a riposo, variabilità della frequenza cardiaca, sonno, peso e la storia più vecchia. Veloq chiede di leggere da entrambi e non dichiara nessuna scrittura.

## Cosa Veloq chiede ad Android di non avere

Veloq blocca i permessi per registrare audio, disegnare sopra altre app, e leggere e scrivere nell'archiviazione condivisa. È il selettore di file del telefono che permette a Veloq di leggere un file che scegli.

## Rete locale e chiave di recupero

Un computer sulla stessa rete trova il tuo telefono tramite la rete locale, e iOS te lo chiede prima. La chiave di recupero viene mostrata dopo che il blocco del telefono conferma che sei tu, dove un blocco è impostato.
