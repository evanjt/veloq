---
title: Een activiteit bewerken
description: De naam, sport en inspanning wijzigen, labels toevoegen, exporteren, er een van de heatmap verbergen en wat op je telefoon blijft.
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

Alles hier begint bij het menu **Meer opties** van de activiteit. Het bevat bewerken, labels, exporteren, sectie aanmaken, verbergen op de heatmap en een link naar de activiteit op intervals.icu als intervals.icu hem een naam gaf.

{{walk activity-more-options}}

## Details bewerken

Wijzig de naam, de sport, de beschrijving en de inspanning, van 1 tot 10. Een naam mag 200 tekens lang zijn en een beschrijving 10.000.

Je wijzigingen blijven op deze telefoon. Ze overleven een synchronisatie en worden nooit terug naar de bron gestuurd. Een veld dat je gelijk laat aan de bron blijft de bron volgen, dus een nieuwe naam op intervals.icu bereikt nog steeds een activiteit waarvan je de naam niet aanraakte. **Origineel herstellen** maakt je bewerking ongedaan.

Het blad toont de dag waarop je de activiteit het laatst wijzigde. Een sport die een gekoppelde krachtset heeft gezet is gemarkeerd met **set by pairing**, zodat je ziet dat je hem niet zelf koos. Onder het formulier toont **Changes** elke bewerking, wat het was en wie het deed: jij, een gekoppelde computer of een koppeling.

{{walk activity-edit}}

## Labels

Typ een label of kies er een die de bibliotheek al heeft. Ze zijn van jou, ze staan op deze telefoon, en ze verschijnen als chips in de filters van de feed. Een label mag 40 tekens zijn, een activiteit draagt er maximaal 20, en hoofdletters maken niet uit. Tags van intervals.icu worden niet als label ingelezen.

{{walk activity-labels}}

Een label hernoemen of verwijderen in de hele bibliotheek kan alleen vanuit Veloq Connect, de pagina die je vanaf een computer bereikt. Zie [Connect](../../connect/).

## Exporteren

Een activiteit kan worden opgeslagen als:

| Formaat | Vereist |
|---|---|
| GPX | een track |
| FIT | een track, opgenomen metingen of krachtsets |
| JSON, CSV | krachtsets |

Een formaat dat de activiteit niet kan maken is grijs, met de reden ernaast.

{{walk activity-export}}

## Een sectie aanmaken

**Sectie aanmaken** zet de activiteit op de kaart: tik waar de sectie begint, tik waar hij eindigt en sla op. Zie [routes en secties](../../routes-and-sections/).

## Verbergen op de heatmap

Verberg een activiteit op de heatmap en hij blijft in je lijsten, je totalen en je secties. Hij wordt alleen van de gloed weggelaten. Instellingen, dan Kaarten, toont wat je hebt verborgen, elk met een knop om het weer te tonen.

{{walk settings-maps}}

## Verwijderen

Er is geen verwijderknop voor één activiteit in de app, ook niet via een gekoppelde computer. Wat er wel is: er een van de heatmap verbergen, hem buiten een route laten en de hele bibliotheek verwijderen. Zie [verwijderen](../../backup-and-privacy/deleting/).
