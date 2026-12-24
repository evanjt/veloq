---
title: Eine Aktivität im Detail
description: Die Karte hinter dem Sheet, die Tabs darauf, die Statistikkarten und woher jeder Wert kommt.
sidebar:
  order: 4
translatedFrom: 26f161950f110ee5b5415b7be689950a385c689c
claims:
  - says: An activity opens as a map with a sheet that rests at Peek, Half or Full, and as one plain page when it has no track.
    proof: src/features/activity/components/ActivityDetailScreenContent.tsx
  - says: The tabs are Charts always, Exercises for strength, Lengths for pool swims, and Route and Sections for activities with GPS when route matching is on.
    proof: src/features/activity/components/ActivityDetailCard.tsx
  - says: Map layers on an activity holds the style, 3D, colour by gradient, and the heatmap, sections and routes around it.
    proof: src/features/maps/components/DetailMapLayers.tsx
  - says: Colour by gradient uses steps at 2, 5 and 10 percent, not a smooth ramp.
    proof: src/features/maps/lib/divergingStep.ts
  - says: The stat cards are load, power, heart rate, cadence, speed, new ground, energy and conditions, and a card whose stream is already drawn as a lane is left out.
    proof: src/features/activity/lib/statListLayout.ts
  - says: The sections tab marks a section on the map on the first tap and opens it on the second.
    proof: src/features/activity/components/ActivitySectionsSection.tsx
  - says: A line at the foot names the source when it is not intervals.icu.
    proof: src/features/activity/components/ActivityProvenance.tsx
  - says: When the activity produced a notification, the charts tab shows, under the stat cards, the notification as it was sent and the figures it was judged on.
    proof: src/features/activity/components/ActivityNotificationClaim.tsx#ActivityNotificationClaim
---

Tippe im Feed auf eine Karte, und die Aktivität öffnet sich.

{{walk tab-feed}}

## Die Karte und das Sheet

Die Strecke liegt auf der Karte, und darüber liegt ein Sheet. Das Sheet bleibt auf drei Höhen stehen, **{{label maps.sheetStop.peek}}**, halb und voll, sodass du die Zahlen lesen kannst und trotzdem siehst, wo du warst. Zieh es zwischen den Höhen hin und her. Eine Aktivität ohne Strecke, eine Einheit im Fitnessstudio oder eine Fahrt auf der Rolle, ist eine einzelne schlichte Seite.

{{walk activity-sheet}}

Auf einem Tablet oder in einem ausreichend breiten Fenster liegt das Sheet neben der Karte statt darüber.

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
- **{{label activityDetail.tabs.route}}** vergleicht diese Aktivität mit deinen anderen auf derselben Route oder sagt dir, dass es noch keine Übereinstimmung gibt.
- **{{label activityDetail.tabs.sections}}** hat eine Karte für jeden Abschnitt, den die Aktivität kreuzt, jeweils mit einem kleinen Diagramm deiner Zeiten. Die oberste Zeile zählt Rekorde, schnellere und langsamere. Tippe einmal auf eine Karte, um sie auf der Karte zu markieren, und noch einmal, um sie zu öffnen. Wische eine weg, um sie aus dieser Aktivität zu entfernen, mit der Möglichkeit, es rückgängig zu machen.

Die Tabs für Route und Abschnitte erscheinen bei Aktivitäten mit GPS, und nur bei eingeschaltetem Routenabgleich. Siehe [Routen und Abschnitte](../../routes-and-sections/).

## Warum du eine Benachrichtigung bekommen hast

Eine Aktivität, die eine Benachrichtigung ausgelöst hat, zeigt unter den Statistikkarten auf ihrem Diagramm-Tab **{{label activity.notificationClaim.title}}**. Dort steht die Benachrichtigung so, wie sie gesendet wurde, und die Werte, nach denen sie beurteilt wurde: deine Zeit auf einem Abschnitt gegen die Zeit, die es zu schlagen galt, oder die Watt einer Schwellenstufe. Wenn der Routenabgleich beim Senden der Benachrichtigung noch nicht abgeschlossen war, steht das dort. Eine Aktivität, die keine ausgelöst hat, zeigt nichts.

## Statistikkarten

Unter den Diagrammen liegen Karten für Trainingsbelastung, Leistung, Herzfrequenz, Trittfrequenz, Geschwindigkeit oder Pace, neues Terrain, Energie und Bedingungen. Eine Karte erscheint, wenn die Aktivität den Wert hat, und eine fällt weg, wenn ihr Datenstrom schon als Spur im Diagramm läuft. Tippe auf eine Karte, um das Sheet dahinter zu öffnen: das Maximum, die Werte daneben und bei der Herzfrequenz die Ruheherzfrequenz und die Variabilität des Tages.

Einige davon sagen, woher sie kommen:

- **Benötigt intervals.icu** steht dort, wo Herzfrequenz-Erholung, Belastung oder Wetter stünden, bei einer Aktivität, die intervals.icu nicht geliefert hat.
- **Neues Terrain** ist der Anteil der Kartenquadrate, die du berührt hast und die keine frühere Aktivität hatte. Siehe [Neues Terrain](../../maps-and-charts/advanced/new-ground/).

## Woher sie kam

Eine Zeile am Ende sagt, woher die Aktivität kam, wenn es nicht intervals.icu ist: auf diesem Telefon aufgezeichnet, aus einer Datei importiert, aus Health Connect oder Apple Health oder aus deiner Garmin-Datei ergänzt.

Wenn ein Teil einer Aktivität nicht gelesen werden konnte, sagt ein Hinweis, welcher, die Strecke oder die Datenströme.
