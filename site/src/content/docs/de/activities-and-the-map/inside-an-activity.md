---
title: Eine Aktivität im Detail
description: Die Karte hinter dem Sheet, die Tabs darauf, die Statistikkarten und woher jeder Wert kommt.
sidebar:
  order: 4
translatedFrom: bae1423468555cf1ca8e32ba2f0eafc8fb8966eb
claims:
  - says: An activity opens as a map with a sheet that rests at Peek, Half or Full, and as one plain page when it has no track.
    proof: src/features/activity/components/ActivityDetailScreenContent.tsx
  - says: The tabs are Charts always, Exercises for strength, Lengths for pool swims, and Route and Sections for activities with GPS when route matching is on.
    proof: src/features/activity/components/ActivityDetailCard.tsx
  - says: Map layers on an activity holds the style, 3D, colour by gradient, and the heatmap, sections and routes around it.
    proof: src/features/maps/components/DetailMapLayers.tsx
  - says: Colour by gradient uses steps at 2, 5 and 10 percent, not a smooth ramp.
    proof: src/features/maps/lib/divergingStep.ts
  - says: The overflow menu in the header holds Edit this screen once the charts have blocks to arrange, as the section, route and fitness screens do.
    proof: src/features/activity/components/ActivityOverflowMenu.tsx
  - says: The stat cards are load, power, heart rate, cadence, speed, new ground, energy and conditions, and a card whose stream is already drawn as a lane is left out.
    proof: src/features/activity/lib/statListLayout.ts
  - says: When critical speed moves, the pace card of that run or swim gives the step, as the power card does for an eFTP step.
    proof: src/features/activity/components/stats/useActivityStats.ts
  - says: The sections tab marks a section on the map on the first tap and opens it on the second.
    proof: src/features/activity/components/ActivitySectionsSection.tsx
  - says: A Where it is row at the foot of the first tab names the places that hold the activity, or the one that needs a look, and opens a list of every place with its status, what it gave and what can be done there.
    proof: src/features/activity/components/ActivityPlaces.tsx
  - says: intervals.icu reads as checked on the day its whole list last named the activity, uploaded on the day it read an upload back, and no longer there from the day the activity left its list.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/places.rs#activity_places
  - says: Under the places the list shows a Changes group of what Veloq recorded about the activity, a day's repeats of one figure folded into the first value before and the last after, and says none have been recorded when it holds none.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/places.rs#changes_read
  - says: When the activity produced a notification, the charts tab shows, under the stat cards, the notification as it was sent and the figures it was judged on.
    proof: src/features/activity/components/ActivityNotificationClaim.tsx#ActivityNotificationClaim
  - says: An activity recorded from a followed plan shows, on its charts tab, one row a step with what it planned and what was done, its time and the plain average in each target's measure, and a step after the end reads Not reached. An activity that kept no step log lists its paired entry's planned steps on their own, and its laps are never lined up with them.
    proof: src/features/activity/components/ActivityPlanSteps.tsx#ActivityPlanSteps
  - says: The Conditions card's temperature is the weather intervals.icu holds for the activity when it has one, and a device sensor reading names the device sensor instead.
    proof: src/features/activity/components/stats/useActivityStats.ts
  - says: The Conditions card's details list the range, strongest gust and direction from the weather series intervals.icu holds, each only when that series is held.
    proof: src/features/activity/components/stats/useActivityStats.ts
---

Tippe im Feed auf eine Karte, und die Aktivität öffnet sich.

{{walk tab-feed}}

## Die Karte und das Sheet

Die Strecke liegt auf der Karte, und darüber liegt ein Sheet. Das Sheet bleibt auf drei Höhen stehen, **{{label maps.sheetStop.peek}}**, halb und voll, sodass du die Zahlen lesen kannst und trotzdem siehst, wo du warst. Zieh es zwischen den Höhen hin und her. Eine Aktivität ohne Strecke, eine Einheit im Fitnessstudio oder eine Fahrt auf der Rolle, ist eine einzelne schlichte Seite.

{{walk activity-sheet}}

Auf einem Tablet oder in einem ausreichend breiten Fenster liegt das Sheet neben der Karte statt darüber.

Die drei Punkte in der Kopfzeile halten die Aktionen der Aktivität. **{{label layout.editTitle}}** öffnet den Editor für Diagramme, Statistikkarten und Zonen, sobald die Diagramme Blöcke zum Anordnen haben. Siehe [die Bildschirme zu deinen machen](../making-the-screens-yours/).

## Die Schaltflächen der Karte

**{{label maps.layers}}** enthält, was die Karte zeichnet:

- den Kartenstil, hell, dunkel oder Satellit;
- 3D-Gelände;
- **{{label maps.colorByGradient}}**, wenn die Aktivität Höhenwerte hat. Das färbt die Strecke in Stufen: eben bis 2 Prozent, dann 2 bis 5, 5 bis 10 und über 10, kühl für bergab und warm für bergauf; <!-- figure: the step edges in maps/lib/divergingStep.ts -->
- die **Heatmap**, **Abschnitte** und **Routen** rund um diese Aktivität. Alle drei sind anfangs aus, und Veloq merkt sich deine Wahl getrennt für Aktivitäts-, Abschnitts- und Routenkarten.

{{walk activity-layers}}

Daneben findest du eine Schaltfläche für die Karte im Vollbild und einen Kompass, der erscheint, wenn du die Karte drehst oder neigst. Tippe auf der Karte auf einen Abschnitt oder die passende Route, und der zugehörige Tab öffnet sich, wobei das Sheet von der niedrigsten Höhe aus angehoben wird.

Welchen Stil, welche 3D-Ansicht oder welche Kamera du beim Verlassen einer Aktivität hattest, bleibt für diese Aktivität gespeichert. Verlässt du die 3D-Ansicht, nachdem du die Kamera bewegt hast, wird das Bild im Feed daraus neu gezeichnet, mit der Möglichkeit, es rückgängig zu machen.

## Die Tabs

- **{{label activityDetail.tabs.charts}}** ist immer da. Siehe [Diagramme lesen](../reading-the-charts/).
- **Übungen** ist der erste Tab bei einer Krafteinheit.
- **Bahnen** gibt es bei einem Bahnschwimmen: eine Tabelle nach Schwimmart und jede einzelne Bahn.
- **{{label activityDetail.tabs.route}}** vergleicht diese Aktivität mit deinen anderen auf derselben Route oder sagt dir, dass es noch keine Übereinstimmung gibt. Darunter listet **{{label routeHistory.changesTitle}}** jede Änderung an einer Route, die diese Aktivität nennt, etwa wenn sie einer Route beitritt oder sich die Route verschiebt, aus der sie gezeichnet wurde, mit dem Abgleich beim Beitritt. Eine Route, die seither in einer anderen aufgegangen ist, zeigt ihre Änderungen weiter. Tippe auf eine, um sie im Verlauf dieser Route zu öffnen.
- **{{label activityDetail.tabs.sections}}** hat eine Karte für jeden Abschnitt, den die Aktivität kreuzt, jeweils mit einem kleinen Diagramm deiner Zeiten. Die oberste Zeile zählt Rekorde, schnellere und langsamere und sagt dann, wie viele Abschnitte sich geändert haben, dass es keiner war oder dass noch geprüft wird. Tippe einmal auf eine Karte, um sie auf der Karte zu markieren, und noch einmal, um sie zu öffnen. Wische eine weg, um sie aus dieser Aktivität zu entfernen, mit der Möglichkeit, es rückgängig zu machen. Wenn die Linie eines Abschnitts neu gezogen wurde oder sich sein Rekord rund um diese Aktivität verschob, sagt das seine Karte in einer Zeile unter dem Diagramm. Tippe auf die Zeile, um die Historie dieses Abschnitts an dieser Stelle zu öffnen. Unter den Karten hält **{{label sectionHistory.changesTitle}}** die Änderungen ohne Karte darüber, etwa einen Abschnitt, den es inzwischen nicht mehr gibt, mit dem Grund und dem Rekord. Sie sagt, wo die Aktivität um die Änderung herum war, nie, dass sie sie verursacht hat.

Die Tabs für Route und Abschnitte erscheinen bei Aktivitäten mit GPS, und nur bei eingeschaltetem Routenabgleich. Siehe [Routen und Abschnitte](../../routes-and-sections/).

## Warum du eine Benachrichtigung bekommen hast

Eine Aktivität, die eine Benachrichtigung ausgelöst hat, zeigt unter den Statistikkarten auf ihrem Diagramm-Tab **{{label activity.notificationClaim.title}}**. Dort steht die Benachrichtigung so, wie sie gesendet wurde, und die Werte, nach denen sie beurteilt wurde: deine Zeit auf einem Abschnitt gegen die Zeit, die es zu schlagen galt, oder die Watt einer Schwellenstufe. Wenn der Routenabgleich beim Senden der Benachrichtigung noch nicht abgeschlossen war, steht das dort. Eine Aktivität, die keine ausgelöst hat, zeigt nichts.

## Der Plan, dem sie folgte

Eine Aktivität, die Veloq aufgezeichnet hat, während sie einem Plan folgte, zeigt auf ihrem Diagramm-Tab **{{label activityDetail.planSteps.title}}**, eine Zeile pro Schritt in der Reihenfolge des Plans. **{{label activityDetail.planSteps.planned}}** ist die Zeit oder Distanz des Schritts und sein Ziel, wie der Plan es schrieb. **{{label activityDetail.planSteps.done}}** ist, wie lange der Schritt dauerte, und der schlichte Durchschnitt des Datenstroms im Maß des Ziels: Watt, Herzfrequenz oder Tempo. Ein Schritt, den die Aufzeichnung nie erreicht hat, liest **{{label activityDetail.planSteps.notReached}}**. Nichts wird gewertet, abgehakt oder eingefärbt.

Nur eine Aufzeichnung, die ihren Schritten folgte, weiß, wo jeder lag. Jede andere Aktivität mit einem Planeintrag mit Schritten zeigt eine zweite Liste **{{label activityDetail.planSteps.title}}** nur mit den geplanten Schritten des Eintrags, jeweils mit Zeit oder Distanz, und ihre Runden bleiben in ihrer eigenen Liste. Keine Zeile verbindet einen Schritt mit einer Runde, auch wenn die Zahlen zufällig passen.

## Statistikkarten

Unter den Diagrammen liegen Karten für Trainingsbelastung, Leistung, Herzfrequenz, Trittfrequenz, Geschwindigkeit oder Pace, neues Terrain, Energie und Bedingungen. Eine Karte erscheint, wenn die Aktivität den Wert hat, und eine fällt weg, wenn ihr Datenstrom schon als Spur im Diagramm läuft. Tippe auf eine Karte, um das Sheet dahinter zu öffnen: das Maximum, die Werte daneben und bei der Herzfrequenz die Ruheherzfrequenz und die Variabilität des Tages.

Ein Lauf oder eine Schwimmeinheit, die deine kritische Geschwindigkeit verschoben hat, zeigt den Schritt auf ihrer Pace-Karte anstelle des Maximums: **{{label statsScreen.criticalSpeed}}**, die erreichte Pace und die Sekunden, um die sie sich verschoben hat. Der eFTP-Schritt einer Radaktivität erscheint genauso auf ihrer Leistungskarte. Ein Schritt, der die gezeigte Pace unverändert lässt, wird nicht gezeigt. Ein Rückgang wird so gezeigt, wie er ist.

Einige davon sagen, woher sie kommen:

- **Benötigt intervals.icu** steht dort, wo Herzfrequenz-Erholung, Belastung oder Wetter stünden, bei einer Aktivität, die intervals.icu nicht geliefert hat.
- **Neues Terrain** ist der Anteil der Kartenquadrate, die du berührt hast und die keine frühere Aktivität hatte. Siehe [Neues Terrain](../../maps-and-charts/advanced/new-ground/).
- **{{label activity.stats.conditions}}** ist die Temperatur aus dem Wetter, das intervals.icu für die Aktivität hat, und die Karte nennt intervals.icu. Die Details nennen den Bereich von Temperatur und gefühlter Temperatur, den Windbereich, die stärkste Böe und die Richtung, aus der der Wind kam: {{label activity.stats.temperatureRange}}, {{label activity.stats.feelsLikeRange}}, {{label activity.stats.windRange}}, {{label activity.stats.strongestGust}} und {{label activity.stats.windFrom}}, gelesen aus den Wetterreihen, die intervals.icu hält. Eine Zeile erscheint nur für eine vorhandene Reihe. Ein Sensorwert ist der deines Geräts, und die Karte nennt ihn **{{label activity.stats.deviceSensor}}**.

## Wo sie liegt

Am Ende des ersten Tabs, unter den Diagrammen oder den Übungen eines Krafttrainings, steht eine Zeile: **{{label activity.places.title}}**. Sie nennt **{{label activity.places.thisPhone}}** und jeden Dienst, der die Aktivität hat, oder das eine, das einen Blick wert ist, etwa **{{label activity.places.status.notUploaded}}**.

{{walk activity-places-row}}

Tipp darauf für die ganze Geschichte.

{{walk activity-places-sheet}}

Die Liste hat eine Zeile pro Ort, und jeder Ort behauptet nur, was Veloq gesehen hat:

- **{{label activity.places.onThisPhone}}** ist deine Bibliothek. Sie sagt, wann die Originaldatei behalten wird und wann Veloq die Aktivität selbst aufgezeichnet hat.
- **intervals.icu** ist geprüft an dem Tag, an dem seine ganze Liste die Aktivität zuletzt nannte, hochgeladen an dem Tag, an dem es einen Upload zurückgelesen hat, oder nicht mehr da ab dem Tag, an dem Veloq bemerkt hat, dass sie die Liste verlassen hat. Eine Kopie unter einem anderen Konto sagt nichts über jetzt.
- **Garmin** ist gelesen an dem Tag, an dem Veloq es gelesen hat. Eine Aktivität, die intervals.icu von Garmin bekam, sagt, dass sie von Garmin kam, was nicht dasselbe ist, wie heute in Garmin zu sein.
- **{{label activity.places.watch.name}}** ist eine Garmin-Uhr am Kabel, gelesen an dem Tag, an dem Veloq sie gelesen hat, oder jetzt, solange sie angeschlossen ist. Siehe [Eine Garmin-Uhr am Kabel](../../sources/garmin-watch-cable/).
- **Health Connect**, **Apple Health** und **{{label activity.places.files}}** sagen, wann sie gelesen wurden.

Unter jedem Ort steht, was er beigetragen hat, etwa die Karte, die Diagramme, die Runden oder die Sätze. Ein Ort, der nichts beigetragen hat, bekommt nichts gutgeschrieben, also wird die Herzfrequenz nur genannt, wenn eine Quelle für sie erfasst wurde.

Unter den Orten listet **{{label activity.places.changes.title}}**, was Veloq als geändert bemerkt hat, die neuesten zuerst, jeweils mit Tag und Grund. Ein Wert, der sich bewegt hat, zeigt den alten und den neuen Wert und sagt, ob intervals.icu einen neuen Wert gesendet hat, Veloq ihn neu gemessen hat oder eine verbundene Datei eine vollständigere Aufzeichnung lieferte. Bei einer Quelle, die die Aktivität verlassen hat, steht, warum die Aktivität blieb. Mehrere Änderungen an einem Wert an einem Tag erscheinen als eine Zeile. Ist nichts erfasst, steht in der Gruppe **{{label activity.places.changes.none}}**, was nicht heißt, dass sich nie etwas geändert hat.

Aus der Liste kannst du die Aktivität auf intervals.icu öffnen, eine Aufzeichnung von Veloq hochladen oder erneut hochladen, Garmin verbinden oder ein Krafttraining entkoppeln. Jede Aktivität, deren Datei Veloq behalten hat, auch ein Import, kann ebenfalls zu intervals.icu hochgeladen werden, und erneut, sobald intervals.icu sie nicht mehr hat. Nichts wird hochgeladen, bevor du tippst.

Wenn ein Teil einer Aktivität nicht gelesen werden konnte, sagt ein Hinweis, welcher, die Strecke oder die Datenströme.

## Eine Aktivität, die du nicht öffnen kannst

Eine entfernte Aktivität öffnet eine Seite mit ihrem Namen, ihrer Sportart, ihrem Tag und ihrer Distanz und dem Tag, an dem sie verschwand. Sie nennt den Grund, wenn er bekannt ist: Sie hat intervals.icu verlassen, sie wurde im Gesundheitsspeicher gelöscht, aus dem sie kam, oder du hast sie in Veloq entfernt. Es gibt keinen Neuversuch, weil nichts mehr zum Herunterladen übrig ist.

Wenn die gespeicherten Details einer Aktivität beschädigt sind und keine Kopie mehr da ist, um sie wiederherzustellen, sagt die Seite das, mit dem Tag, an dem Veloq es bemerkt hat. Veloq probiert zuerst seine Kopien, du siehst das also erst, wenn sie aufgebraucht sind.
