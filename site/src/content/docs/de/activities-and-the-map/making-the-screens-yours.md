---
title: Die Bildschirme zu deinen machen
description: Welche Blöcke jeder Bildschirm zeigt, in welcher Reihenfolge, und wie du das änderst.
sidebar:
  order: 8
translatedFrom: f471fc9df6c14534e9c8b25cebe0ed82408382d9
claims:
  - says: Edit screens turns blocks on or off and moves them up or down, and Done saves, Cancel leaves and Reset to default restores.
    proof: src/features/settings/screens/EditLayoutSheet.tsx
  - says: The screens that can be edited are section, route, fitness, activity, the feed card and insights.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screen_layout.rs
  - says: On the activity screen the charts are always shown, and zones and stat cards can be switched on or off but their order does not change.
    proof: src/features/activity/components/ActivityChartsSection.tsx
  - says: On the feed card the duration is always shown.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screen_layout.rs
---

Nicht jeder will denselben Bildschirm. Wer schwimmt, braucht keine Leistungsspur, und wer läuft, braucht nicht auf jeder Feed-Karte die Trittfrequenz. Bei den meisten Bildschirmen kannst du wählen, was sie zeigen.

## Bildschirme bearbeiten

Öffne die Einstellungen, dann **{{label layout.editScreens}}**. Wähle einen Bildschirm, schalte dann seine Blöcke ein oder aus und verschiebe sie nach oben oder unten. **{{label common.done}}** speichert, **{{label common.cancel}}** lässt alles, wie es war, und **{{label layout.reset}}** stellt den Ausgangszustand wieder her.

{{walk settings-edit-screens}}

{{walk tab-settings}}

Du kannst auch vom Bildschirm selbst dorthin gelangen: über das Haltemenü der Feed-Karte, über einen Hinweis am Fuß der Diagramme, der sagt, wie viele Blöcke ausgeblendet sind, und die Bildschirme für Abschnitte, Routen, Fitness und Aktivitäten haben jeweils einen eigenen Zugang, der einer Aktivität in ihrem Kopfzeilenmenü.

Das lässt sich bearbeiten:

- Seiten für **Abschnitte** und **Routen**: ihre Blöcke. Der Leistungsblock eines Abschnitts wird immer angezeigt.
- **Fitness**: ihre Blöcke.
- **Aktivität**: Die Diagramme werden immer angezeigt. Zonen und Statistikkarten lassen sich ein- oder ausschalten, ihre Reihenfolge ändert sich aber nicht. Dreizehn Diagrammspuren sind aus, bis du sie wählst, und ihre Reihenfolge lässt sich ändern.
- **Feed-Karte**: Distanz, Dauer und Höhenmeter. Die Dauer wird immer angezeigt.
- **Insights**: welche Kategorien erscheinen. Sie lassen sich ausblenden, aber nicht umsortieren.

Eine Kategorie, die zu einer Sportart gehört (Rekorde, Trends, Routen, Effizienztrends, veraltete Rekorde und Abschnittsänderungen), öffnet eine Seite mit einem Bereich „Sportarten“. Er hat für jede Sportartenfamilie in deiner Bibliothek einen Schalter, zu Beginn alle an. Schaltest du eine Familie aus, verschwinden ihre Zeilen aus dieser Kategorie und aus dem Insights-Widget. Hat deine Bibliothek nur eine Familie, gibt es keine Schalter.

## Die Übersichtskarte

Die Karte oben im Feed hat eine eigene Seite, **{{label settings.summaryCard}}**: ob sie angezeigt wird, ob ihre Sparkline angezeigt wird und welche Werte sie enthält. Siehe [den Feed](../the-feed/).
