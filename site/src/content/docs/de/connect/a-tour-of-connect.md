---
title: Ein Rundgang durch Connect
description: Der Rahmen der Connect-Seite, die Seiten darin, was sie kann und das Telefon nicht kann, und was nur auf dem Telefon geht.
sidebar:
  order: 3
translatedFrom: e7b334b6e7a66e6e94c3c5b063193a0b09a239fe
claims:
  - says: The sidebar groups the pages as Training, Analysis and Strength, with Library and Settings at the foot.
    proof: web/connect/pages.ts
  - says: Every page, filter and selection has its own address, so Back, bookmarks and copied links work.
    proof: web/connect/router.ts
  - says: Saved views are kept on the phone, so every linked browser sees them.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/saved_views.rs
  - says: The page keeps a copy that anyone who can use that browser can read, and draws pages it already holds without the phone, dated as of the last sync.
    proof: web/connect/copy.ts
  - says: Every edit offers undo in a toast.
    proof: web/connect/ui/Toast.tsx
  - says: Maps, Summary card, Notifications and Backup show on the computer and do not change there.
    proof: web/connect/settings.ts
  - says: Each chart can be viewed as a table, saved as a CSV or saved as an image.
    proof: web/connect/charts/ChartToolbar.tsx
---

Connect ist Veloq auf einem breiten Bildschirm und liest die Bibliothek auf deinem Telefon. Diese Seite ist eine Karte davon. Wenn du das noch nicht getan hast, kommt zuerst [einen Computer verknüpfen](../linking-a-computer/).

{{walk connect-frame}}

## Der Rahmen

Links verläuft die Seitenleiste, in Gruppen. **Training** enthält Aktivitäten, Kalender, Karte, Routen und Abschnitte. **Analyse** enthält Fitness, Umfang, Kurven, Zonen, Zeiträume, Erkunden und Einblicke. **Kraft** enthält Kraft, Übungen und Workouts. Bibliothek und Einstellungen stehen ganz unten, und eine Live-Einheit erscheint in der oberen Leiste nur, solange das Telefon eine aufzeichnet.

Oben findest du die Suche, den Verbindungs-Chip und ein Kontomenü mit Sprache, Design, Textgröße, dem Schalter für die Kopie und einem, mit dem du Einzeltasten-Kürzel ausschaltest. Drücke `Ctrl K` (`⌘ K` auf dem Mac) für die Befehlspalette und `?` für die Tasten. Jede Seite hat auch eine kurze Taste, aufgelistet unter [Tastenkürzel](../advanced/keyboard-shortcuts/).

Jede Seite, jeder Filter und jede Auswahl steht in der Adresse, deshalb funktioniert Zurück, ein Lesezeichen bringt dich zur selben gefilterten Tabelle zurück, und ein kopierter Link öffnet dieselbe Ansicht in einem anderen verknüpften Browser.

## Was ein breiter Bildschirm dazugibt

- **Aktivitäten** ist eine Tabelle von allem, mit Filtern für Sportart, Distanz, Zeit und mehr, Spalten, die du wählst und in der Breite änderst, Summen und Gruppierung nach Label. Wähle Zeilen aus, um sie zu vergleichen, zu labeln, aus der Heatmap auszublenden oder zu exportieren.
- **Vergleichen** legt zwei oder mehr Aktivitäten, Abschnitte oder Übungen über dieselben Achsen.
- **Fitness, Umfang, Kurven, Zonen und Zeiträume** nehmen einen Datumsbereich und zeichnen ihn größer, als ein Telefon es kann. Zeiträume stellt zwei Bereiche nebeneinander.
- **Erkunden** trägt jede Zahl gegen jede andere auf und legt eine Gerade hindurch. [Die Analyseseiten](../advanced/the-analysis-pages/) sagen, wie.
- **Abschnitte** und **Routen** haben die Listen und das Bearbeiten. Die Seite eines Abschnitts hält ihren Verlauf unter dem Tab {{label connectPage.sections.history}}, und die Seite einer Route endet mit ihrem eigenen, eine Seite nach der anderen. Ein Abschnitt, den es nicht mehr gibt, zeigt seinen Verlauf trotzdem, und der Änderungslink einer Aktivität öffnet ihn an diesem Eintrag. Das [Erkennungslabor](../advanced/the-detection-lab/) probiert Abschnittseinstellungen auf einer Karte aus, bevor du sie behältst.
- **Workouts** baut ein gespeichertes Krafttraining mit einer Tastatur.

Ansichten, die du speicherst, liegen auf dem Telefon, jeder verknüpfte Browser sieht sie also.

## Diagramme und Tabellen als Dateien

Jedes Diagramm hat ein Menü, um es als Tabelle anzusehen, die CSV zu speichern oder ein Bild zu speichern. Eine Tabelle speichert die Spalten, die du siehst.

## Dinge ändern

Änderungen, die du hier machst, werden auf dem Telefon gemacht. Wo sich eine Änderung zurücknehmen lässt, bietet ihr Hinweis Rückgängig an, und `Ctrl Z` nimmt die letzte zurück. Eine Änderung braucht das Telefon: Wenn Veloq nicht offen und vor dir ist, sagt die Seite das und wartet. Lesen geht auch ohne.

## Hintergrundaufgaben

Die Bibliothek listet jede Aufgabe, die das Telefon ausführt, unter ihrer Gruppe. Jede Zeile zeigt den Zustand der Aufgabe, worauf sie wartet und ihren letzten Lauf. Ein Computer, den du mit Bearbeitungsrecht verknüpft hast, bekommt außerdem die Schaltflächen, die das Telefon für diese Aufgabe anbietet, etwa Pausieren und Jetzt ausführen. Ein Backup oder einen Abschnittslauf abzubrechen fragt zuerst nach, wie das Telefon es tut. Ein Computer, der nur zum Lesen verknüpft ist, sieht die Liste und keine Schaltflächen.

## Was auf dem Telefon bleibt

Manche Einstellungen werden hier gelesen und auf dem Telefon geändert: Karten, die Übersichtskarte und Benachrichtigungen, und die Backup-Seite berichtet nur. Sensoren, Aufzeichnen, dein Konto, Backup und Wiederherstellen und das Leeren des Caches gibt es nur auf dem Telefon. Eine einzelne Aktivität zu löschen ist nicht möglich, weder hier noch auf dem Telefon außerhalb eines Debug-Panels. Sie aus der Heatmap auszublenden, sie aus einer Route auszulassen und die ganze Bibliothek zu löschen sind die Möglichkeiten, die es gibt.

## Ohne das Telefon arbeiten

Mit eingeschalteter Kopie öffnen sich Seiten, die schon vorliegen, ohne das Telefon und tragen **Stand** mit der Uhrzeit. Eine Seite, die nicht vorliegt, sagt, dass sie dein Telefon braucht. [Einen Computer verknüpfen](../linking-a-computer/) sagt, wie du die Kopie ausschaltest.
