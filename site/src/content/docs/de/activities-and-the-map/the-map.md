---
title: Die Karte
description: Alle Aktivitäten auf einer Karte, ihre Filter und Ebenen, was ein Tippen bewirkt und was unter einem Punkt durchläuft.
sidebar:
  order: 7
translatedFrom: 98065b794518dc79b050e7c25e3d4f309326e82b
claims:
  - says: The Map tab draws a dot per activity in the sport's colour, clusters dots when they are close, fades them over a year, and draws tracks from zoom 11.
    proof: src/features/maps/lib/regionalMapLayerSpecs.ts
  - says: The map's filters are sport chips, a period, date, distance, duration and climb sliders, and a name search that lists five at most.
    proof: src/features/maps/lib/mapPeriod.ts
  - says: Map layers turns on 3D, Activities, Sections, Heatmap and Routes, and holds fit all activities.
    proof: src/features/maps/components/MapLayersMenu.tsx
  - says: Sections appear on their own from zoom 13 and go below zoom 11 until you switch them yourself.
    proof: src/features/maps/hooks/useSectionAutoToggle.ts
  - says: With the heatmap on, tapping bare map from zoom 11 lists the activities under the tap, grouped by route and section.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/under_point.rs
  - says: At most 500 activities are listed under a tap and 100 tracks are drawn.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/under_point.rs
  - says: The raised filters' Apply to heatmap switch decides whether the filter also narrows the heatmap and what a tap under it lists.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/tiles/kept.rs
---

Der Tab **{{label navigation.map}}** zeigt alle deine Aktivitäten auf einer Karte.

{{walk tab-map}}

## Was du siehst

Jede Aktivität ist ein Punkt in der Farbe ihrer Sportart, sodass eine Laufrunde und eine Radrunde unterschiedlich aussehen. Punkte, die nah beieinander liegen, werden zu einem Punkt mit einer Zahl zusammengefasst. Ein Punkt verblasst mit dem Alter: von voller Farbe bei einer neuen Aktivität bis zu etwa einem Drittel bei einer, die ein Jahr oder mehr zurückliegt. Zoome bis etwa auf die Breite einer Stadt, dann werden Strecken eingezeichnet. Die Karte öffnet sich mit der gesamten Zeit und dort, wo du sie zuletzt gelassen hast.

## Filter

Das Sheet am unteren Rand hat zwei Höhen. Heruntergezogen zeigt es Sport-Chips mit Zahlen, den Zeitraum und eine Zählzeile. Hochgezogen kommen mit **{{label mapScreen.showFilters}}** eine Namenssuche und Schieberegler für Datum, Distanz, Dauer und Anstieg dazu. Ein Schieberegler stellt den Filter erst ein, wenn du den Griff loslässt. **{{label mapScreen.applyFilterToHeatmap}}** legt fest, ob der Filter auch die Heatmap eingrenzt. Ist der Schalter an, zeigt die Heatmap nur die Aktivitäten, die der Filter behält. Ist er aus, zeigt die Heatmap die ganze Bibliothek, während Punkte und Strecken weiter dem Filter folgen. Der Schalter ist abgeblendet und nennt den Grund, solange die Heatmap in den Einstellungen aus oder unter **{{label maps.layers}}** ausgeblendet ist.

Ist der Routenabgleich an und gibt es in der Bibliothek eine Route oder einen Abschnitt, endet die Zeitraum-Zeile mit **{{label settings.routesAndSections}}**, das die Routenliste öffnet.

- **Zeitraum:** gesamte Zeit, dieses Jahr, sechs Monate, drei Monate, ein Monat, eine Woche.
- **Datum:** ein eigener Tagesbereich, den die Zeitraum-Schaltfläche dann benennt. Wählst du wieder einen Zeitraum, ersetzt er ihn.
- **Distanz und Dauer:** ein unteres und ein oberes Ende, das von der kürzesten bis zur längsten der gewählten Sportarten reicht. Bei imperialen Einheiten steht die Distanz in Meilen.
- **Anstieg:** Die Schaltfläche Anstieg bietet Gesamt und Pro km (Pro Meile bei imperialen Einheiten) über einen Balken, wie im Feed, und die beiden lassen sich kombinieren. Eine Aktivität ohne Anstieg, oder bei Pro km eine unter einem Kilometer, wird ausgelassen, solange der Balken gesetzt ist. Das heruntergezogene Sheet nennt einen gesetzten Anstieg und löscht ihn zusammen mit den anderen versteckten Filtern. Die Schaltfläche fehlt, wenn keine Aktivität einen Anstieg hat.
- **Name:** höchstens fünf Treffer. Wähle einen aus, dann springt die Karte dorthin und öffnet sein Popup.

Die Zählzeile liest sich wie „40 Aktivitäten · 38 auf der Karte“. Tippe darauf, um zu sehen, wie viele kein GPS haben und wie viele noch heruntergeladen werden. <!-- figure: an example of the count line, not a stored figure -->

## Ebenen

**{{label maps.layers}}** öffnet sich mit Hell, Dunkel und Satellit nebeneinander, und ein Tipp stellt den Kartenstil ein, den du willst. Satellit ist offline ausgegraut. Darunter schaltet es 3D-Gelände, Aktivitäten, Abschnitte, Heatmap und Routen ein oder aus, jeweils mit einer Legende dazu, was ihre Farben bedeuten. Dort liegt auch **{{label maps.fitAll}}**. Routen sind anfangs aus. Aktivitäten, Heatmap und Routen werden zwischen den Besuchen gemerkt. Abschnitte und 3D nicht.

{{walk map-layers}}

Abschnitte schalten sich selbst ein, wenn du nah heranzoomst, und aus, wenn du herauszoomst, bis du sie selbst umschaltest. Dafür muss der Routenabgleich an sein.

Die anderen runden Schaltflächen springen einmalig zu deinem Standort und richten eine gedrehte Karte wieder aus. 3D-Gelände kippt die Karte, die du gerade ansiehst.

## Auf die Karte tippen

- Ein Cluster zoomt auf das, was er enthält.
- Punkte an derselben Stelle fächern sich auf.
- Eine Aktivität, ein Abschnitt oder eine Route öffnet ein Popup. Liegen mehrere Abschnitte unter dem Tippen, wirst du gefragt, welcher gemeint ist.

## Was unter einem Punkt durchläuft

Ist die Heatmap an, tippe auf freie Karte, sobald du nah genug herangezoomt bist, dass Strecken gezeichnet werden. Veloq listet dann auf, was schon dort war. Das Sheet trägt die Überschrift **{{label mapScreen.underPoint}}** und gruppiert die Aktivitäten nach Route, nach Abschnitt und „nicht in einer Route“. Gibt es zwei Arten von Gruppen, wählt ein Filter eine davon. Wähle eine Gruppe, dann werden ihre Strecken gezeichnet, und ein Pfeil öffnet die Route oder den Abschnitt.

Das Sheet listet höchstens 500 Aktivitäten und zeichnet höchstens 100 Strecken, und es sagt „von“, wenn es weniger gezeichnet als gefunden hat. Wo dein Tippen landet, zählt auch ein Stück Umgebung mit, sodass ein Tippen neben die Straße die Straße trotzdem findet. <!-- figure: the limits in persistence/under_point.rs -->

## Die Heatmap

Schalte sie über die Ebenen ein, oder schalte sie in den Einstellungen unter Karten aus und lösche ihre Kacheln. Sie wird auf deinem Telefon aus deinen eigenen Strecken gezeichnet. Wie das geht und was die Farben bedeuten, steht in [der Heatmap](../../maps-and-charts/advanced/the-heatmap/). Kartenstile, Satellit und 3D stehen in [Kartenstile und Satellitenabdeckung](../../maps-and-charts/advanced/map-styles-and-satellite/) und [3D-Gelände](../../maps-and-charts/advanced/terrain-3d/). Karten, die du dir angesehen hast, bleiben offline nutzbar: [Offline-Karten](../../maps-and-charts/advanced/offline-maps/).
