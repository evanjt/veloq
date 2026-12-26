---
title: Widgets und Kurzbefehle
description: Die Widgets für den Home-Bildschirm, wie aktuell sie sind und die Wege, Veloq von außerhalb der App zum Aufzeichnen bereit zu öffnen.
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

Veloq hat fünf Widgets für den Home-Bildschirm und einige Wege, die App zum Aufzeichnen bereit zu öffnen. Alles davon liegt auf dem Telefon, nichts wird an einen Server gesendet.

## Die Widgets

- **Zusammenfassung**: ein Hauptwert, wie er sich über die Tage der Grafik verändert hat, und eine Grafik nur des Hauptwerts mit ihren beiden Grenzen. Größere Größen fügen Form, deine ergänzenden Werte und eine Aufzeichnungstaste hinzu. Siehe unten.
- **Letzte Aktivität**: die letzte Aktivität, wie sie auf ihrer Route abgeschnitten hat, und eventuelle Rekorde.
- **Insights**: deine wichtigsten Insights, und du wählst, welche Arten.
- **Kraft**: ein Körperdiagramm der letzten dreißig Tage.
- **Plan**: was heute geplant ist, und bei einem mittleren Widget auch die nächsten zwei Tage. Siehe unten.

Unter Android lässt sich jedes Widget in der Größe ändern, und Zusammenfassung und Insights haben einen Einrichtungsbildschirm, auf dem du bis zu vier ergänzende Werte auswählst. Der Einrichtungsbildschirm der Zusammenfassung hat auch die Wahl der Ermüdungslinie. Auf einem iPhone liegen Widgets nur auf dem Home-Bildschirm, nicht auf dem Sperrbildschirm. Für die Auswahl der Werte oder der Insight-Arten braucht es iOS 17, und ein älteres iPhone zeigt einen festen Satz.

### Was die Zusammenfassung zeigt

Jede Größe liest sich in derselben Reihenfolge: der Name, eine große Zahl, ihre Veränderung in Worten, dann die Grafik.

- **Klein**: der Hauptwert und seine Veränderung, etwa „+6“ über „30 Tage“, dann eine Grafik des Hauptwerts. Wo das Feld breit genug ist, stehen Form und ihre Zone neben dem Hauptwert.
- **Mittel**: links der Hauptwert, seine Veränderung und seine Grafik. Rechts stehen der Wert der Ermüdung, die Form mit ihrer Zone und deine ergänzenden Werte. Niedrige Felder und große Schrift lassen die letzten Werte zuerst weg.
- **Groß**: dasselbe, mit sechs Wochen Form über ihren Zonen. Ab 300 dp Höhe bekommt auch die Ermüdung eine Grafik unter dem Hauptwert.

Die Veränderung umfasst die Tage, die die Grafik zeigt, und die Beschriftung sagt, wie viele. Mit weniger Verlauf nennt sie die tatsächliche Zahl der Tage.

Die Grafik zeichnet nur den Hauptwert. Die Ermüdungslinie ist standardmäßig aus, also teilt sie die Grafik nicht mehr. Um sie einzuschalten, nimm **Ermüdungslinie anzeigen** in den Einstellungen der Zusammenfassungskarte in der App, oder die Wahl auf dem Einrichtungsbildschirm des Widgets unter Android und in seinem Bearbeitungsbildschirm auf dem iPhone. Die Ermüdung bekommt dann eine eigene Grafik mit ihrem Namen, ihrer Zahl und ihren Grenzen. Auf einem kleinen oder mittleren Widget nimmt sie den letzten ergänzenden Werten Platz weg. Ist das Feld für beide zu klein, bleibt die Ermüdung eine Zahl.

Ohne Fitnessquelle führt das Widget mit der Zeit der Woche, dann mit den Aktivitäten und dem Gewicht der Woche und zeichnet keine Grafik. Die Wahl des Hauptwerts auf dem eigenen Einrichtungsbildschirm des Widgets listet die Woche neben Fitness, Form und HRV, und ein Widget, das auf eines davon gestellt ist, behält es.

Die Skala der Grafik beginnt nicht bei null. Sie reicht vom niedrigsten bis zum höchsten Wert der gezeigten Tage, nach außen gerundet, und ist nie schmaler als 10 Punkte. Beide Grenzen stehen dabei, und unter der Linie ist keine Füllung. Ein ruhiger Monat kann daher steil aussehen, also lies die Grenzen und die Veränderung in Worten. <!-- figure: LOAD_PLOT_SPAN in home/lib/plotScale.ts -->

Widgets werden nach jeder Synchronisierung aktualisiert. Android aktualisiert sie außerdem alle sechs Stunden, wenn Netz und Akku es hergeben, und wo du die Garmin-Prüfung im Hintergrund eingeschaltet hast, läuft sie zuerst im selben Durchgang. Ein iPhone lädt etwa alle vier Stunden neu, aber wann, entscheidet iOS. Nach mehr als einem Tag ohne Aktualisierung wird die Alterszeile auf beiden gelb. Abgemeldet oder in der Demo zeigt ein Widget Beispielwerte, die als Demo gekennzeichnet sind.

### Was Plan zeigt

Plan ist deine Woche auf dem Home-Bildschirm, ohne das Scrollen. Klein zeigt den ersten Eintrag von heute, mit einer Zahl für alles andere, was an dem Tag geplant ist. Mittel zeigt heute, morgen und übermorgen, je eine Zeile. Ein Tag ohne Eintrag sagt das, und die Zeilen behalten in beiden Fällen ihren Platz.

Das Widget hält die kommende Woche auf dem Telefon und wählt heute nach dem eigenen Datum des Telefons, es rückt also um Mitternacht weiter, ohne dass du Veloq öffnest. Tippe auf eine Zeile, und Plan öffnet sich an diesem Tag.

Rennen, Einheiten und deine eigene freie Zeit werden gezeigt. Notizen bleiben draußen, ebenso eine Krankheits- oder Verletzungsmarke, die eine verbundene Quelle geschickt hat, denn jeder kann auf einen Home-Bildschirm blicken. Ist in der kommenden Woche nichts geplant, oder hat Veloq den Plan noch nicht geschrieben, bittet das Widget dich, Veloq zu öffnen. Abmelden oder das Löschen der Bibliothek leert es.

## Von außerhalb mit der Aufzeichnung beginnen

Jeder dieser Wege öffnet Veloq auf dem Aufzeichnungsbildschirm mit gewählter Sportart. Du tippst trotzdem auf Start. Das ist Absicht, damit ein Tipp in der Tasche nichts aufzeichnet.

| | Android | iPhone |
|---|---|---|
| App-Symbol gedrückt halten | Drei zuletzt genutzte Sportarten | Drei zuletzt genutzte Sportarten |
| Kachel in den Schnelleinstellungen | Ja | Nein |
| Kontrollzentrum, Sperrbildschirm, Aktionstaste | Nein | iOS 18 und neuer |
| Siri, Spotlight, Kurzbefehle | Nein | „Aktivität auf Veloq starten“ oder eine zuletzt genutzte Sportart |
| Widget-Taste | Zusammenfassung, mittel und größer | Zusammenfassung, mittel und groß |

## Außerhalb der App während der Aufzeichnung

Eine Aufzeichnung unter Android hat eine Benachrichtigung mit Uhr, Distanz, Durchschnittsgeschwindigkeit und einer Streckenspur sowie Tasten für Pause, Runde und Beenden. Ein iPhone hat eine Live Activity und die Dynamic Island mit Uhr, Distanz, Geschwindigkeit und Spur und ab iOS 17 eine Pause-Taste. Ein iPad hat keine Live Activities. [Benachrichtigungen](../notifications/) listet auf, was Veloq sonst noch ausgibt.
