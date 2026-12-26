---
title: Experimentelle Funktionen
description: Die fünf unfertigen Funktionen hinter einem Schalter, was jede hinzufügt und worauf du dich einlässt, wenn du eine einschaltest.
sidebar:
  order: 5
translatedFrom: ff829c332791b32b7b5a8785b8e7cb4ce6697ac2
claims:
  - says: There are five experimental features, each off until turned on, and no switch turns them all on.
    proof: src/features/settings/lib/experimentalFeatures.ts#EXPERIMENTAL_FEATURES
  - says: A surface that belongs to a feature shows only while that feature is explicitly on.
    proof: src/features/settings/lib/experimental.ts#isExperimentalOn
  - says: The experimental page sits in the Developer group of Settings.
    proof: src/features/settings/components/DeveloperSection.tsx#DeveloperSection
  - says: Section correlations is a card on section pages, and its list chip needs a source that serves wellness.
    proof: src/features/routes/hooks/useWellnessLinksShown.ts#useWellnessLinksShown
  - says: Check Garmin in the background is a switch of its own, and the background check reads it.
    proof: modules/veloqrs/rust/veloqrs/src/push/garmin_check.rs#EXPERIMENTAL_FEATURE
  - says: The same switch lets Veloq send a Garmin watch the sections it is owed while Veloq is closed, and only to a watch that has taken sections before.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/watch_sections.rs#owed_watches
  - says: Climbing bests is a section of the best efforts screen.
    proof: src/features/fitness/screens/BestEffortsScreen.tsx#ClimbingSection
  - says: Update activities from Garmin gates the swap, the stub update, the automatic swap and the upload of originals that change intervals.icu's copy.
    proof: src/features/settings/lib/experimental.ts#garminAccountShown
  - says: Grade adjusted draws both directions of a running section or route on one plot.
    proof: src/features/routes/components/section/PerformanceChartPanel.tsx
---

Fünf Funktionen in Veloq sind Vorschauen. Sie sind aus, sie bleiben versteckt, solange sie aus sind, und jede wird mit einem eigenen Schalter eingeschaltet. Diese Seite ist der eine Ort, an dem sie beschrieben werden. Die anderen Seiten lassen sie weg und verweisen hierher.

Öffne **{{label experimental.title}}** in der Gruppe **{{label about.developer}}** ganz unten in den Einstellungen. Die Zeile zeigt, wie viele eingeschaltet sind.

Die Seite beginnt mit einem Hinweis: {{label experimental.previewNote}} Jeder Schalter gilt nur für seine eigene Funktion, einen Hauptschalter gibt es nicht.

## Was hinter einem Schalter steckt

### {{label experimental.sectionCorrelations.title}}

{{label experimental.sectionCorrelations.blurb}} Schaltest du sie ein, bekommen Abschnittsseiten eine Karte, die Wellness-Werte wie Schlaf oder Ruhepuls neben dein Tempo auf dem Abschnitt stellt, und die Abschnittsliste bekommt einen Chip. Der Chip braucht eine Quelle, die Wellness liefert.

### {{label experimental.garminUpdate.title}}

{{label experimental.garminUpdate.blurb}} Vier Dinge verändern **dein intervals.icu-Konto** und stehen deshalb hinter diesem Schalter: eine Kopie gegen Garmins Datei austauschen, eine Platzhalter-Aktivität aktualisieren, der automatische Austausch und das Hochladen von Originaldateien. Die Garmin-Verbindung selbst, mit Anmeldung und Abruf, liegt nicht dahinter. Nur eine Demo-Bibliothek hält ihre Garmin-Bildschirme hinter dem Schalter, denn in einer Demo gibt es kein Garmin zum Verbinden.

### {{label experimental.garminBackgroundCheck.title}}

{{label experimental.garminBackgroundCheck.blurb}} Sie ist aus, bis du sie einschaltest. Ohne Garmin-Schlüssel sagt die Prüfung das und fragt Garmin nichts.

Derselbe Schalter hält die Abschnitte auf deiner Uhr aktuell, während Veloq geschlossen ist. Lauf an einem Dienstag eine Bestzeit, öffne Veloq nicht, und sobald der Lauf gespeichert ist, schickt das Handy dem Veloq-Bildschirm auf deiner Garmin die neue Bestzeit zum Jagen. Er erreicht nur eine Uhr, die schon Abschnitte vom Veloq-Bildschirm bekommen hat, zeigt keine Benachrichtigung, und ist die Uhr außer Reichweite, versucht er es später noch einmal.

### {{label experimental.climbingBests.title}}

{{label experimental.climbingBests.blurb}} Sie fügt dem Bildschirm mit den Bestleistungen einen Kletterbereich hinzu, für die Sportarten, bei denen man klettert.

### {{label experimental.gradeAdjusted.title}} ({{label experimental.beta}})

{{label experimental.gradeAdjusted.blurb}} Die Diagramme eines Lauf-Abschnitts oder einer Laufroute bekommen eine Ansicht, die beide Richtungen als steigungsbereinigtes Tempo in einem Plot zeigt.

## Worauf du dich einlässt

Der Hinweis auf der Seite sagt: Wer eine einschaltet, nimmt in Kauf, dass ihre Daten in einem künftigen Update gelöscht werden können, denn es sind Vorschauen. Jede Zeile hat einen Link, {{label experimental.open}}, dorthin, wo die Funktion zu sehen ist. Bei den Abschnittskorrelationen und beim steigungsbereinigten Tempo ist das ein Beispielabschnitt aus deiner Bibliothek, und die Zeile sagt es, wenn in deiner Bibliothek noch nichts die Funktion zeigt. Bei den anderen ist es der Garmin-Bildschirm, den beide Garmin-Funktionen öffnen, und der Bildschirm mit den Bestleistungen.

## Debug-Modus

Der Debug-Modus ist keine experimentelle Funktion. Er fügt ein Entwickler-Dashboard und Diagnosen auf Aktivitäts-, Abschnitts- und Routenseiten hinzu und wird freigeschaltet, indem du ganz unten in den Einstellungen auf die Versionszeile tippst. [Die Einstellungsreferenz](../settings-reference/) sagt, wie.
