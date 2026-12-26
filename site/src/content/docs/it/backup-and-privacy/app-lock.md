---
title: Blocco dell'app
description: Cosa ferma il blocco dell'app, cosa lascia aperto e come attivarlo.
sidebar:
  order: 10
translatedFrom: 5d68c35dbb147de0a785473d1eacc38f271d8732
claims:
  - says: App lock asks the phone's own unlock, and Veloq keeps no passcode of its own.
    proof: src/shared/app/deviceAuthentication.ts#appUnlock
  - says: Turning the lock on or off, or choosing a longer time away, asks for the unlock first, and a refusal changes nothing.
    proof: src/features/settings/components/AppLockSection.tsx#AppLockSection
  - says: The lock is a cover over the screens. The library file is plain SQLite and is not encrypted by the app.
    proof: modules/veloqrs/rust/veloqrs/Cargo.toml
  - says: The recorder is never covered, so a recording can be paused and saved while Veloq is locked.
    proof: src/shared/app/appLock.ts#lockCovers
  - says: A linked computer or browser can read while Veloq is locked, and cannot write until it is unlocked.
    proof: src/shared/app/appLock.ts#isFrontUnlocked
  - says: On Android 12 and older the lock blocks screenshots of Veloq while it is on.
    proof: modules/veloq-app-lock/android/src/main/java/com/veloq/applock/PictureRule.kt#pictureRule
  - says: With no screen lock set, the library and the recovery key are open to anyone holding the phone.
    proof: src/features/settings/hooks/useScreenLock.ts#useScreenLock
  - says: The storage note and the recovery key screen say whether the phone has a screen lock, and say nothing when the lock cannot be read.
    proof: src/features/settings/components/StorageStatsPanel.tsx#DeviceLockLine
---

Il blocco dell'app chiede il tuo volto, la tua impronta o il codice del telefono quando apri Veloq. È spento finché non lo accendi, e niente in Veloq te lo chiede.

## Attivalo

Apri **{{label settings.title}}**, poi **{{label appLock.settings.title}}** sotto **{{label settings.groupKeeps}}**. Accendi **{{label appLock.settings.switch}}**.

{{walk settings-app-lock}}

Prima il telefono conferma che sei tu. Spegnerlo, o scegliere un tempo di assenza più lungo, lo chiede di nuovo. Se rifiuti, non cambia niente. Un telefono senza blocco schermo non può usarlo: imposta prima un codice, un PIN o una sequenza.

Scegli per quanto tempo Veloq può restare in background prima di chiedere di nuovo: a ogni ritorno, oppure dopo 1, 5 o 15 minuti. Il valore predefinito è 1 minuto. Chiudere l'app lo chiede sempre.

## Cosa ferma

Chi ha in mano il tuo telefono sbloccato non può curiosare in Veloq. Le schermate sono nascoste, e lo è anche l'immagine di Veloq nel selettore delle app.

## Cosa non ferma

- **I file.** Nasconde le schermate. Non cifra la libreria sul telefono.
- **La registrazione.** Il registratore non è mai coperto. Puoi mettere in pausa, fermare e salvare un'attività senza sbloccare. Le impostazioni di sensori e archiviazione restano in attesa.
- **Widget e notifiche.** Mostrano ciò che hai scelto per loro.
- **Computer e browser collegati.** Possono ancora leggere. Non possono cambiare niente finché non sblocchi Veloq.
- **Schermate su Android 12 e precedenti.** Finché il blocco è attivo, il telefono non può farne di Veloq. Le versioni di Android più recenti non sono interessate.

## Il blocco del telefono e la libreria

Veloq non cifra il file della libreria. A tenerlo lontano da chi raccoglie il telefono è il blocco schermo del telefono. La nota sotto la barra dell'archiviazione in **{{label settings.storage}}** dice in quale caso ti trovi.

Senza blocco schermo, chiunque abbia il telefono in mano può aprire Veloq e leggere la libreria. Può anche mostrare la chiave di recupero, che non chiede nulla. Imposta un codice, un PIN o una sequenza per impedirlo.

Il blocco non ferma questi casi:

- **Un telefono con root**, o un software con lo stesso accesso di Veloq.
- **Un software che gira come Veloq.** Può leggere ciò che legge Veloq.
- **Attrezzature speciali**, usate su un telefono sbloccato dopo l'ultimo riavvio.

## Il blocco dell'iPhone

Un iPhone recente può anche richiedere Face ID per qualsiasi app, dalla schermata Home. Quel blocco è separato da questo. Tiene inoltre il contenuto dell'app fuori dalle anteprime delle notifiche, come descrive la guida di Apple per [bloccare o nascondere un'app](https://support.apple.com/guide/iphone/lock-or-hide-an-app-iph00f208d05/ios). Il blocco di Veloq non tocca le notifiche.
