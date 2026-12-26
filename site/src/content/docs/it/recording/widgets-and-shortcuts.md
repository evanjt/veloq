---
title: Widget e scorciatoie
description: I widget della schermata Home, quanto sono aggiornati e i modi per aprire Veloq pronta a registrare da fuori dell'app.
sidebar:
  order: 6
translatedFrom: dc940169f3ba9c1e62f4959bd3d53a6092cc527c
claims:
  - says: Every one-tap way into recording opens the record screen idle, so a tap in a pocket does not start a recording.
    proof: src/features/recording/lib/armCountdown.ts
  - says: On Android a Quick Settings tile opens an activity, and on iPhone a Control, Siri, Spotlight and Shortcuts can open one.
    proof: widget/android/java/RecordTileService.kt
  - says: A Control needs iOS 18, and Siri and Shortcuts offer a start phrase for the sports the athlete has recorded.
    proof: widget/ios/shared/VeloqAppShortcuts.swift
  - says: Choosing the metrics of the summary widget on an iPhone needs iOS 17, and an older iPhone gets a fixed set.
    proof: widget/ios/VeloqWidget/WidgetMetricIntent.swift
  - says: The widget age line turns amber after a day, on Android and on iPhone.
    proof: widget/android/java/SnapshotAge.kt
  - says: The Android widget refreshes in the background on a schedule, and every sync refreshes it.
    proof: modules/veloqrs/android/src/main/java/com/veloq/WidgetDataRefreshWorker.kt
  - says: Signed out or in the demo, a widget shows sample data marked as the demo.
    proof: src/features/home/lib/widgetSnapshot.ts
  - says: The Plan widget picks its days by the phone's date, so it moves on at midnight without the app, and each row opens Plan on that day.
    proof: widget/android/java/PlanWidgetModel.kt#dayUrl
  - says: A note, and an illness or injury mark a source sent, never reach the Plan widget.
    proof: modules/veloqrs/rust/veloqrs/src/widget_snapshot/plan.rs#shown
  - says: A plan change asks for a widget refresh.
    proof: src/features/home/hooks/usePlanWidgetRewrite.ts#scheduleWidgetSnapshot
---

Veloq ha cinque widget per la schermata Home e alcuni modi per aprire l'app già pronta a registrare. Tutto resta sul telefono, senza inviare nulla a un server.

## I widget

- **Summary**: una cifra principale, come è cambiata nei giorni del grafico, e un grafico della sola cifra principale con i suoi due limiti stampati. Le dimensioni più grandi aggiungono la forma, le tue cifre di supporto e un pulsante di registrazione. Vedi sotto.
- **Latest activity**: l'ultima attività, come si è confrontata sul suo percorso, ed eventuali record.
- **Insights**: i tuoi insight principali, e scegli tu quali tipi.
- **Strength**: un diagramma del corpo degli ultimi trenta giorni.
- **Plan**: cosa è pianificato oggi e, su un widget medio, anche i due giorni successivi. Vedi sotto.

Su Android ogni widget si ridimensiona, e Summary e Insights hanno una schermata di configurazione dove scegli fino a quattro cifre di supporto. La schermata di configurazione di Summary ha anche la scelta della linea della fatica. Su iPhone i widget stanno solo nella schermata Home, non nella schermata di blocco. Scegliere le cifre, o i tipi di insight, richiede iOS 17, e un iPhone più vecchio mostra un insieme fisso.

### Cosa mostra Summary

Ogni dimensione si legge nello stesso ordine: il nome, un numero grande, la sua variazione a parole, poi il grafico.

- **Small**: la cifra principale e la sua variazione, per esempio "+6" sopra "30 days", poi un grafico della cifra principale. Dove il riquadro è abbastanza largo, forma e la sua zona stanno accanto alla cifra principale.
- **Medium**: la cifra principale, la sua variazione e il suo grafico a sinistra. A destra ci sono il numero della fatica, la forma con la sua zona e le tue cifre di supporto. Con riquadri bassi e testo grande, le ultime cifre spariscono per prime.
- **Large**: lo stesso, con sei settimane di forma sopra le sue zone. Da 300 dp di altezza, anche la fatica ha un grafico sotto la cifra principale.

La variazione copre i giorni che il grafico mostra, e la didascalia dice quanti. Con meno storico dice il numero reale di giorni.

Il grafico disegna solo la cifra principale. La linea della fatica è spenta per impostazione predefinita, quindi non condivide più il grafico. Per accenderla, usa **Show fatigue line** nelle impostazioni della scheda riepilogo nell'app, oppure la scelta nella schermata di configurazione del widget su Android e nella sua schermata di modifica su iPhone. La fatica ottiene allora un grafico tutto suo, con nome, numero e limiti. Su un widget small o medium prende spazio alle ultime cifre di supporto. Quando il riquadro è troppo piccolo per entrambi, la fatica resta un numero.

Senza una fonte di fitness, il widget apre con il tempo della settimana, poi con le attività e il peso della settimana, e non disegna nessun grafico. La scelta del titolo principale nella schermata di configurazione del widget elenca la settimana accanto a fitness, forma e HRV, e un widget impostato su uno di questi lo mantiene.

La scala del grafico non parte da zero. Va dal valore più basso al più alto dei giorni mostrati, arrotondato verso l'esterno, e non è mai più stretta di 10 punti. Entrambi i limiti sono stampati e non c'è riempimento sotto la linea. Un mese stabile può quindi sembrare ripido, perciò leggi i limiti e la variazione a parole. <!-- figure: LOAD_PLOT_SPAN in home/lib/plotScale.ts -->

I widget si aggiornano dopo ogni sincronizzazione. Android li aggiorna anche ogni sei ore quando ha rete e batteria da spendere, e dove hai attivato il controllo Garmin in background, quello gira per primo nello stesso passaggio. Un iPhone ricarica circa ogni quattro ore, ma è iOS a decidere quando. Dopo un giorno senza aggiornamento, la riga dell'età diventa ambra su entrambi. Senza account o in demo, un widget mostra cifre di esempio segnate come demo.

### Cosa mostra Plan

Plan è la tua settimana sulla schermata Home, senza scorrere. Small mostra la prima voce di oggi, con il conteggio di tutto il resto pianificato quel giorno. Medium mostra oggi, domani e dopodomani, una riga ciascuno. Un giorno senza nulla lo dice, e le righe tengono il loro posto in ogni caso.

Il widget tiene sul telefono la settimana in arrivo e sceglie oggi dalla data del telefono stesso, quindi va avanti a mezzanotte senza aprire Veloq. Tocca una riga e Plan si apre su quel giorno.

Gare, sessioni e il tuo tempo libero compaiono. Le note restano fuori, e così il segno di malattia o infortunio mandato da una fonte collegata, perché chiunque può dare un'occhiata a una schermata Home. Senza nulla di pianificato nella settimana in arrivo, o quando Veloq non ha ancora scritto il piano, il widget ti chiede di aprire Veloq. Uscire dall'account o eliminare la libreria lo svuota.

## Iniziare a registrare da fuori

Ognuno di questi apre Veloq sulla schermata di registrazione con lo sport già scelto. Devi comunque toccare start. È voluto, così un tocco in tasca non registra niente.

| | Android | iPhone |
|---|---|---|
| Tieni premuta l'icona dell'app | Tre sport recenti | Tre sport recenti |
| Riquadro Impostazioni rapide | Sì | No |
| Centro di controllo, schermata di blocco, tasto Azione | No | iOS 18 e successivi |
| Siri, Spotlight, Comandi rapidi | No | "Start an activity on Veloq", oppure uno sport recente |
| Pulsante del widget | Summary, medium e oltre | Summary, medium e large |

## Fuori dall'app mentre registri

Una registrazione su Android ha una notifica con cronometro, distanza, velocità media e una traccia del percorso, e pulsanti per pausa, giro e fine. Un iPhone ha una Live Activity e la Dynamic Island con cronometro, distanza, velocità e traccia, e un pulsante di pausa da iOS 17 in poi. Un iPad non ha le Live Activity. [Notifiche](../notifications/) elenca cos'altro pubblica Veloq.
