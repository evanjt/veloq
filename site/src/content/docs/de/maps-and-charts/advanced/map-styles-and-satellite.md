---
title: Kartenstile und Satellitenabdeckung
description: Was Hell, Dunkel, Satellit und Smart jeweils zeichnen und warum Luftbilder in manchen Ländern scharf sind und in anderen nicht.
sidebar:
  order: 2
translatedFrom: 3729ae6b43bcf6fe0d99545809063e5859d2c19a
claims:
  - says: The map styles are light, dark and satellite, and the choice may also be Smart; each activity type can override the default.
    proof: src/features/maps/components/mapStyles.ts#MapStyleChoice
  - says: Smart draws imagery only when the phone is online and a regional survey covers the ground, and draws the fallback map everywhere else.
    proof: src/features/maps/lib/drawnMapStyle.ts#drawnMapStyle
  - says: The fallback is the theme's own map unless Light or Dark is chosen, and it is offered only while some choice is Smart.
    proof: src/features/settings/components/MapsSection.tsx#MapsSection
  - says: Satellite imagery is never kept on the phone, so a Satellite choice offline draws the theme's map.
    proof: src/features/maps/lib/drawnMapStyle.ts#drawnMapStyle
  - says: Imagery is asked of regional providers first, each answering only the tiles inside its own boxes and zoom range, and a global layer with no box answers everywhere.
    proof: modules/veloqrs/rust/veloqrs/src/basemap/composite.rs#candidates
  - says: Imagery counts as sharp where any regional provider's box shares ground with the map, and the global layer does not count.
    proof: modules/veloqrs/rust/veloqrs/src/basemap/composite.rs#imagery_sharp
  - says: The global layer loses detail past tile zoom 14.
    proof: modules/veloqrs/rust/veloqrs/src/basemap/composite.rs#SATELLITE_COMPOSITE
  - says: A provider that answers a tile with a known blank picture where it has no imagery is treated as having no tile, and the next provider is asked.
    proof: modules/veloqrs/rust/veloqrs/src/basemap/composite.rs#BlankTile
  - says: A global map settles Smart once, from the ground it first opens on, and does not change style as you pan.
    proof: src/features/maps/hooks/useOpenImagerySharp.ts#useOpenImagerySharp
  - says: The regional providers are national or state aerial surveys, such as swisstopo, IGN, NAIP, and the German Länder, and the global layer is Sentinel-2 cloudless.
    proof: src/features/maps/styles/satelliteSources.ts#SATELLITE_SOURCES
  - says: Each source's credit is shown on the map and in full on the licences screen.
    proof: src/features/maps/lib/mapSourceCredits.ts#MAP_SOURCE_CREDITS
---

Unter {{label navigation.settings}}, {{label settings.maps}} legt **{{label settings.defaultStyle}}** fest, was eine Karte zeichnet: die helle Karte, die dunkle Karte, Satellitenbilder oder **{{label settings.smartSatellite}}**. Mit **{{label settings.customiseByActivity}}** kann eine Aktivitätsart einen anderen Stil oder eine andere 3D-Einstellung bekommen als der Rest.

{{walk settings-maps}}

## Was jeder Stil zeichnet

Hell und Dunkel sind die Vektorkarte: Straßen, Gewässer und Beschriftungen, die das Telefon aus Kacheln selbst zeichnet. {{label settings.satellite}} sind Luftaufnahmen. **{{label settings.smartSatellite}}** ist beides: Luftbilder dort, wo sie scharf sind, die Vektorkarte dort, wo nicht.

## Warum Luftbilder irgendwo scharf sind

Kein einzelner Anbieter hat scharfe Luftaufnahmen der ganzen Welt. Veloq fragt mehrere.

- **Regionale Anbieter** sind nationale oder staatliche Luftbildvermessungen, etwa swisstopo für die Schweiz, IGN für Frankreich, NAIP für die USA und die Vermessungen mehrerer deutscher Länder und anderer Staaten. Jeder antwortet nur für Gelände innerhalb seiner eigenen Rechtecke und Zoomstufen, und die App führt sie in einer Reihenfolge, die festlegt, wer oben liegt, wenn sich zwei überlappen.
- **Die globale Ebene** sind wolkenfreie Sentinel-2-Bilder. Sie antwortet überall und verliert ab Kachel-Zoom 14 an Detail, aus der Nähe ist sie also unscharf.

Jede Kachel wird bei dem regionalen Anbieter angefragt, dem dieses Gelände gehört. Das Gebiet eines Anbieters ist ein Rechteck über einem Land, das kein Rechteck ist. Nahe einer Grenze kann er deshalb mit einem Bild antworten, das er für „hier gibt es keine Aufnahme“ bereithält. Veloq kennt diese Bilder, behandelt eines als fehlende Kachel und fragt den nächsten Anbieter.

## Was Smart macht

{{diagram map-picks-satellite}}

Smart heißt „Luftbild nur, wenn es scharf ist“. Luftbilder werden gezeichnet, wenn das Telefon online ist und ein regionaler Anbieter das Gelände abdeckt, das die Karte zeigt. Überall sonst wird die Ersatzkarte gezeichnet, und die Einstellung **{{label settings.smartFallback}}** legt fest, welche: **{{label settings.smartFallbackTheme}}** folgt dem hellen oder dunklen Design der App, oder du stellst sie fest auf {{label settings.light}} oder {{label settings.dark}}. Diese Einstellung erscheint nur, solange irgendeine Auswahl Smart ist.

Die Schärfe wird für das Gelände geprüft, das die Karte zeigt. Die Karte einer Aktivität fragt nach ihrer Route. Die Karte mit allem fragt einmal, nach dem Gelände, auf dem sie sich zuerst öffnet, und behält die Antwort. So ändert sich der Stil nicht unter deinen Fingern, während du die Karte verschiebst.

## Satellit offline

Luftbilder werden nie auf dem Telefon gespeichert. Offline gibt es nichts zu zeichnen, deshalb zeichnet eine Karte, die auf Satellit steht, stattdessen die Vektorkarte des Designs. Deine Auswahl bleibt unberührt, und die Luftbilder kommen zurück, sobald die Verbindung wieder da ist. Die Vektorkarte wird gespeichert, darum springt sie ein; siehe [Offline-Karten](../offline-maps/).

## Quellenangaben

Jede Quelle möchte genannt werden. Die Karte zeigt einen kurzen Hinweis auf die Quelle, die sie gerade zeichnet, und der Lizenzbildschirm hat jede vollständige Quellenangabe samt Lizenz.
