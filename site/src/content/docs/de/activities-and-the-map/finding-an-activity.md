---
title: Eine Aktivität finden
description: Suchen nach Name, eingrenzen nach Datum, Distanz, Dauer, Anstieg, Sportart und Label, und was du tun kannst, wenn nichts passt.
sidebar:
  order: 3
translatedFrom: 98706ba3a5851cab3d259b452791e20069641b3a
claims:
  - says: The search field looks through the whole library on the phone, matching the name or the sport, ignoring case, accents and surrounding spaces.
    proof: src/features/activity/lib/feedFilter.ts
  - says: The filter panel has Last 90 days, This year and Last year presets, and bars for date, distance, duration and climb.
    proof: src/features/activity/components/FeedFilterPanel.tsx
  - says: A bar with both handles on its ends is no filter.
    proof: src/features/activity/lib/feedFilter.ts
  - says: Filters of different kinds all have to hold, and chips of one kind are alternatives.
    proof: src/features/activity/lib/feedFilter.ts
  - says: When the phone's list runs out and a name or dates are set, the feed offers a search of intervals.icu.
    proof: src/features/activity/lib/remoteSearch.ts
---

Tippe oben im Feed auf das Suchfeld: Es öffnet die Filter und nimmt einen Namen entgegen. Beides arbeitet auf der ganzen Bibliothek auf deinem Telefon, nicht nur auf dem Teil, durch den du gescrollt hast.

{{walk tab-feed}}

## Suche

Das Feld vergleicht den Namen einer Aktivität oder ihre Sportart. Groß- und Kleinschreibung, Akzente und überzählige Leerzeichen spielen keine Rolle, mit Großbuchstaben findest du also auch einen klein geschriebenen Namen. Auch die Sportart zählt: Eine Suche nach der Art Freiwasser findet die Schwimmeinheiten. Ein Tipp ins Feld öffnet die Filter. Wenn du einen Namen abschickst, schließen sie sich und der Name bleibt als Chip stehen, und wenn du die Suche schließt, wird der Name gelöscht und die Filter schließen sich.

## Filter

Das Panel bleibt über der Liste angeheftet, solange es offen ist.

{{walk feed-filter-panel}}

- **Sportart-Chips**, etwa Rad, Lauf, Wasser, Zu Fuß und Kraft.
- **Vier Schaltflächen**, Datum, Distanz, Dauer und Anstieg, auf dem Telefon zwei mal zwei. Drückst du eine, erscheint darunter ihre Leiste und jede andere verschwindet, und drückst du sie noch einmal, verschwindet sie. Eine Schaltfläche, deren Filter gesetzt ist, ist hervorgehoben. Jede Leiste hat zwei Griffe; lässt du beide an den Enden, filtert sie nichts. Die Datumsleiste bringt Voreinstellungen für die letzten 90 Tage, dieses Jahr und letztes Jahr mit.
- **Anstieg** bietet eine Wahl zwischen Gesamt und Pro km (Pro Meile bei imperialen Einheiten) über eine Leiste. Gesamt sind alle gestiegenen Höhenmeter. Pro km teilt den Anstieg durch die Distanz in Kilometern, eine Aktivität unter einem Kilometer oder ohne Distanz oder ohne Anstieg hat also keinen Wert und wird ausgelassen, solange er gesetzt ist. Beide lassen sich setzen, und sie wirken zusammen. Die Schaltfläche fehlt, wenn keine Aktivität in der Bibliothek einen Anstieg hat, und die Suche in deinem intervals.icu-Konto wird nicht angeboten, solange ein Anstiegsbereich gesetzt ist.
- **Label-Chips**, die am häufigsten benutzten zuerst. Woher Labels kommen, steht unter [eine Aktivität bearbeiten](../editing-an-activity/).

Filter verschiedener Art addieren sich: ein Lauf, und über zehn Kilometer, und letztes Jahr. Chips derselben Art sind Alternativen: Wählst du zwei Sportarten, siehst du beide.

Bei geschlossenem Panel erscheint jeder gesetzte Filter als Chip, den du entfernen kannst, mit der Zahl der Treffer.

## Nichts gefunden

Der Feed sagt, welche Filter er benutzt hat, und bietet **{{label common.clearFilters}}** an.

## Wenn das Telefon sie nicht hat

Ist die Liste zu Ende und du hast einen Namen eingegeben oder einen Datumsbereich gesetzt, erscheint **{{label feed.remote.offer}}**. Das fragt intervals.icu, zeigt, was es findet, unter einer eigenen Überschrift, und ein Tipp auf einen Treffer lädt ihn herunter und öffnet ihn. Dafür muss ein intervals.icu-Konto verbunden sein. intervals.icu begrenzt, wie viele Treffer eine Namenssuche liefert, und die App sagt es, wenn das passiert.

Die Karte hat eigene Filter, beschrieben unter [die Karte](../the-map/).
