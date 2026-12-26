---
title: Wenn sich ein Abschnitt oder eine Route ändert
description: Warum sich eine Linie verschiebt, teilt, zusammengeführt wird oder verschwindet, warum das ein paar Aktivitäten dauern kann und wie du liest, was sich geändert hat.
sidebar:
  order: 5
translatedFrom: cff8332c0a912a974892fecfe5dcccf3d6278865
claims:
  - says: A line that moves a little sideways, with its ends close to where they were, is redrawn at once. A larger move waits until several activities in a row draw it there.
    proof: modules/veloqrs/rust/tracematch/src/sections/identity.rs#RECUT_SIDEWAYS_M
  - says: A section that is no longer found is dissolved only after the same run of activities, so one activity cannot make it leave.
    proof: modules/veloqrs/rust/tracematch/src/sections/identity.rs#DEFAULT_K
  - says: A longer cut that leaves off more than a set share of a section's activities is separate ground, and splits off.
    proof: modules/veloqrs/rust/tracematch/src/sections/identity.rs#SPLIT_SHED_SHARE
  - says: When two sections turn out to be the same ground, one takes the other over, and a much shorter section does not take a much longer one's ground.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/identity.rs#MERGE_SIZE_RATIO
  - says: A section that left keeps its ground for a number of arrivals, and ground that forms again within it comes back as the same section.
    proof: modules/veloqrs/rust/tracematch/src/sections/identity.rs#TOMBSTONE_HORIZON_STEPS
  - says: A re-cut recalculates the record when the old best time was set over a different extent.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/history.rs#KIND_PR_REBASED
  - says: Putting a stored version back pins it, and the pin stays until the athlete lets go of it.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/history.rs#KIND_REVERTED
  - says: The Sections tab of an activity shows the newest change that names the activity under the section's row, and the changes of sections with no row below the list.
    proof: src/features/activity/components/ActivitySectionsSection.tsx
  - says: A change on an activity opens the section's history at that entry, which stays marked.
    proof: src/features/routes/screens/SectionHistoryCard.tsx
  - says: A section that merged or dissolved keeps its history, and its page points to the section that took over.
    proof: src/features/routes/screens/SectionHistoryCard.tsx
  - says: A route's history records activities joining and leaving, taking in and merging into other routes, splitting and dissolving.
    proof: modules/veloqrs/rust/veloqrs/src/migrations/m20261224_160832_route_history.sql
---

Deine Abschnitte werden nicht einmal gezeichnet und dann liegen gelassen. Jede neue Aktivität ist ein weiteres Indiz, und ab und zu sagen die Indizien, dass eine Linie ein wenig falsch gezeichnet wurde. Veloq zeichnet sie neu und schreibt auf, warum.

## Was einen Abschnitt ändert

- **Eine Linie verschiebt sich.** Neue Aktivitäten liegen ein wenig neben der alten Linie, also wird die Linie über ihnen neu gezeichnet. Der Abschnitt bleibt derselbe Abschnitt, auf leicht anderer Strecke.
- **Ein Abschnitt teilt sich.** Ein längerer Schnitt ist nur so lange eine Neuzeichnung, wie er die Aktivitäten des Abschnitts behält. Würde er mehr als {{fact sections.splitShedPercent}} Prozent davon auslassen, ist er eigene Strecke und spaltet sich als eigener Abschnitt ab.
- **Zwei Abschnitte werden zusammengeführt.** Zwei Linien stellen sich als ein Stück Strecke heraus. Einer übernimmt, und der andere scheidet in ihn hinein aus. Ein viel kürzerer Abschnitt übernimmt nie die Strecke eines viel längeren.
- **Ein Abschnitt verschwindet.** Die Strecke wird nicht mehr gefunden, also wird der Abschnitt aufgelöst.

Du kannst einen Abschnitt auch selbst ändern, und auch das steht in seinem Verlauf. [Einen Abschnitt korrigieren](../fixing-a-section/) behandelt das.

## Warum es mehrere Aktivitäten braucht

Eine einzelne seltsame Aktivität soll deine Abschnitte nicht neu zeichnen. Eine Linie, die sich bis zu {{fact sections.sidewaysWaitMetres}} Meter seitlich verschiebt und deren Enden sich um weniger als {{fact sections.endWaitMetres}} Meter bewegen, wird sofort neu gezeichnet. Alles Größere wartet, bis {{fact sections.changeConfirmations}} Aktivitäten hintereinander danach verlangen. Ein Abschnitt, der nicht mehr gefunden wird, wird erst nach derselben Reihe aufgelöst.

Eine Änderung zeigt sich also ein paar Aktivitäten nach ihrem ersten Anzeichen. Synchronisierst du eine Bibliothek auf einmal, endet sie mit denselben Linien wie eine, die Aktivität für Aktivität synchronisiert wurde.

## Wo eine Änderung erscheint

Öffne eine Aktivität und tippe auf den Tab **{{label activityDetail.tabs.sections}}**. Ein Abschnitt, dessen Linie sich rund um diese Aktivität geändert hat, sagt das in einer Zeile unter seiner Zeile. Ein Abschnitt ohne Zeile in der Aktivität listet seine Änderung in der Karte **{{label sectionHistory.changesTitle}}** unter der Liste.

Tippe auf eine Änderung, um den **{{label sectionHistory.title}}** des Abschnitts zu öffnen. Der Eintrag, von dem du kommst, ist markiert, und die Seite scrollt zu ihm. Dieselbe Seite erreichst du auch über das Menü eines Abschnitts.

{{walk activity-section-change}}

Eine Aktivität war bei einer Änderung dabei. Verursacht hat sie sie nicht, deshalb sagt die Zeile, was mit dem Abschnitt geschehen ist, und nicht, wer es getan hat.

## Vorher und nachher lesen, und eine Linie fixieren

Jeder Eintrag sagt, was sich geändert hat, und wenn möglich, warum: Die Enden liegen jetzt dort, wo die meisten deiner Aktivitäten umkehren, oder ein Stück wurde entfernt, weil es nur wenige Aktivitäten abdecken. Darunter stehen die Aktivitäten, die nach der Änderung kamen.

Ein Eintrag zu einem neuen Schnitt hat eine Schaltfläche **{{label sectionHistory.beforeAndAfter}}**. Sie zeichnet die alte und die neue Linie allein auf die Karte, sodass du siehst, wo sie auseinandergehen. Ein Eintrag mit nur einer Linie hat stattdessen **{{label sectionHistory.showOnMap}}**.

Ein neuer Schnitt kann den Rekord verschieben. Wurde die alte Bestzeit über eine andere Ausdehnung aufgestellt, wird der Rekord für den aktuellen Anfang und das aktuelle Ende des Abschnitts neu berechnet, und der Eintrag sagt das. Reihen winziger Neuzeichnungen, die nichts bewegt haben, werden zu einer gedämpften Zeile zusammengefaltet, wie [Einen Abschnitt lesen](../reading-a-section/) beschreibt.

**Was eine Fixierung hält.** Der Verlauf bewahrt gespeicherte Versionen der Linie auf. **{{label sectionHistory.revert}}** setzt eine davon zurück und fragt vorher. Der Abschnitt ist dann auf diese Linie fixiert, und die Erkennung lässt sie dort, bis du auf **{{label sectionHistory.unpin}}** tippst. Auch das Lösen wird im Verlauf festgehalten, und die Erkennung zeichnet die Linie von da an wieder selbst.

{{walk section-history}}

## Wohin Abschnitte gehen, wenn sie verschwinden

Ein Abschnitt, der zusammengeführt oder aufgelöst wurde, wird nicht gelöscht. Seine Seite öffnet sich mit seinem Verlauf, der sagt, was aus ihm geworden ist. Ein zusammengeführter Abschnitt verweist auf den, der ihn übernommen hat, und ein Abschnitt mit gespeicherter Linie lässt sich wiederherstellen. Bildet sich innerhalb von {{fact sections.returnArrivals}} neuen Aktivitäten nach dem Verschwinden eines Abschnitts wieder Strecke an derselben Stelle, kommt sie als derselbe Abschnitt zurück, mit seinem Namen und seinem Verlauf.

Abschnitte, die ein App-Update ersetzt hat, bleiben ebenfalls erhalten. Sie stehen unter **{{label sectionHistory.seeRetired}}** in den Einstellungen für Routen und Abschnitte, und Wiederherstellen bringt einen so zurück, wie er war.

{{walk settings-routes-and-sections}}

## Routen

Eine Route ist eine Gruppe ganzer Aktivitäten, ihre Änderungen drehen sich also darum, wer dazugehört. Ihr Verlauf sagt, wann eine Aktivität dazukam oder ging, wann die Route eine andere Route aufnahm oder in eine aufging, wann sich eine Route von ihr abspaltete, wann sich ihre Referenzaktivität änderte und wann sie aufgelöst wurde. Eine hinzukommende Aktivität zeigt, wie genau sie gepasst hat. [Wie Routen abgeglichen werden](../advanced/how-routes-are-matched/) nennt die Regel.

Eine Route, die in einer anderen aufgegangen ist, behält ihren Verlauf, und ihre Seite verweist auf die Route, die sie aufgenommen hat. Den Verlauf einer Route öffnest du von ihrer Seite aus, genauso wie bei einem Abschnitt.
