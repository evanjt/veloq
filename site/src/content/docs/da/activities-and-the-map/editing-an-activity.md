---
title: Redigér en aktivitet
description: Skift navn, sport og indsats, tilføj labels, eksportér, skjul en aktivitet fra heatmappet, og hvad der bliver på din telefon.
sidebar:
  order: 6
translatedFrom: f172cea0b198402b0cb215bc0fb1505812fb0bcc
claims:
  - says: Edit details changes the name, sport, description and effort, and the changes stay on the phone and are never sent to the source.
    proof: src/features/activity/lib/activityEdit.ts
  - says: The edit sheet shows the day the activity was last edited, and lists each edit with what it was and who made it.
    proof: src/features/activity/screens/ActivityEditSheet.tsx
  - says: A name takes up to 200 characters and a description up to 10,000.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/activity/edits.rs
  - says: A label takes up to 40 characters, an activity carries up to 20, and case does not matter.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/activity/labels.rs
  - says: GPX needs a track, FIT needs a track, recorded samples or strength sets, and JSON and CSV need strength sets.
    proof: src/features/activity/lib/activityExportAvailability.ts
  - says: Hiding an activity from the heatmap leaves it in lists, totals and sections.
    proof: src/features/activity/components/ActivityOverflowMenu.tsx
  - says: There is no way to delete a single activity on the phone outside Debug mode.
    proof: src/features/activity/components/ActivityOverflowMenu.tsx
---

Alt her starter fra aktivitetens menu **More options**. Den rummer redigering, labels, eksport, opret strækning, skjul fra heatmappet og et link til aktiviteten på intervals.icu, når intervals.icu har navngivet den.

{{walk activity-more-options}}

## Redigér detaljer

Ret navn, sport, beskrivelse og indsats fra 1 til 10. Et navn kan være op til 200 tegn og en beskrivelse op til 10.000.

Dine ændringer bliver på denne telefon. De overlever en synkronisering, og de bliver aldrig sendt tilbage til kilden. Et felt, du lader være, som kilden har det, bliver ved med at følge kilden, så en omdøbning på intervals.icu når stadig frem til en aktivitet, hvor du ikke rørte navnet. **Restore original** fortryder din redigering.

Arket viser den dag, du sidst ændrede aktiviteten. En sport, som et parret løftesæt har sat, er mærket **set by pairing**, så du kan se, at det ikke var dit valg. Under formularen viser **Changes** hver redigering med, hvad den var, og hvem der lavede den: dig, en forbundet computer eller en parring.

{{walk activity-edit}}

## Labels

Skriv en label eller vælg en, som biblioteket allerede har. De er dine, de bor på denne telefon, og de vises som chips i feedets filtre. En label kan være op til 40 tegn, en aktivitet kan have op til 20, og store og små bogstaver er ligegyldige. Tags fra intervals.icu bliver ikke læst ind som labels.

{{walk activity-labels}}

At omdøbe eller fjerne en label i hele biblioteket kan kun gøres fra Veloq Connect, siden du når fra en computer. Se [Connect](../../connect/).

## Eksport

En aktivitet kan gemmes som:

| Format | Kræver |
|---|---|
| GPX | et spor |
| FIT | et spor, optagede målinger eller styrkesæt |
| JSON, CSV | styrkesæt |

Et format, aktiviteten ikke kan lave, er gråtonet med årsagen ved siden af.

{{walk activity-export}}

## Opret en strækning

**Create section** sætter aktiviteten på kortet: tryk, hvor strækningen starter, tryk, hvor den slutter, og gem. Se [ruter og strækninger](../../routes-and-sections/).

## Skjul fra heatmappet

Skjul en aktivitet fra heatmappet, og den bliver i dine lister, dine totaler og dine strækninger. Den bliver bare holdt ude af gløden. Indstillinger og derefter Kort viser, hvad du har skjult, hver med en knap til at vise den igen.

{{walk settings-maps}}

## Sletning

Der er ingen sletning af en enkelt aktivitet i appen, heller ikke over en forbundet computer. Du kan skjule en fra heatmappet, holde den uden for en rute eller slette hele biblioteket. Se [sletning](../../backup-and-privacy/deleting/).
