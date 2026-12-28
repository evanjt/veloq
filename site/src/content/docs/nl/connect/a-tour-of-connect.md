---
title: Een rondleiding door Connect
description: Het kader van de pagina Connect, de pagina's erin, wat hij kan wat de telefoon niet kan en wat alleen op de telefoon staat.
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

Connect is Veloq op een breed scherm, dat de bibliotheek op je telefoon leest. Deze pagina is een kaart ervan. [Een computer koppelen](../linking-a-computer/) komt eerst als je dat nog niet hebt gedaan.

{{walk connect-frame}}

## Het kader

Links loopt de zijbalk, in groepen. **Training** bevat Activiteiten, Kalender, Kaart, Routes en Secties. **Analyse** bevat Fitness, Volume, Curven, Zones, Periodes, Verkennen en Inzichten. **Kracht** bevat Kracht, Oefeningen en Trainingen. Bibliotheek en Instellingen staan onderaan, en een Live-sessie verschijnt in de bovenbalk alleen terwijl de telefoon er een opneemt.

Bovenaan staan de zoekbalk, de verbindingschip en een accountmenu met taal, thema, tekstgrootte, de schakelaar voor de kopie en een om sneltoetsen met één toets uit te zetten. Druk op `Ctrl K` (`⌘ K` op een Mac) voor het opdrachtenpalet, en `?` voor de toetsen. Elke pagina heeft ook een korte toets, opgesomd in [sneltoetsen](../advanced/keyboard-shortcuts/).

Elke pagina, elk filter en elke selectie staat in het adres, dus Terug werkt, een bladwijzer brengt je terug bij dezelfde gefilterde tabel en een gekopieerde link opent dezelfde weergave in een andere gekoppelde browser.

## Wat een breed scherm toevoegt

- **Activiteiten** is één tabel van alles, met filters voor sport, afstand, tijd en meer, kolommen die je kiest en vergroot, totalen en groeperen op label. Selecteer rijen om te vergelijken, te labelen, van de heatmap te verbergen of te exporteren.
- **Vergelijken** zet twee of meer activiteiten, secties of oefeningen over één stel assen.
- **Fitness, Volume, Curven, Zones en Periodes** nemen een datumbereik en tekenen het groter dan een telefoon kan. Periodes zet twee bereiken naast elkaar.
- **Verkennen** zet elk cijfer uit tegen elk ander en past een lijn. [De analysepagina's](../advanced/the-analysis-pages/) zeggen hoe.
- **Secties** en **Routes** hebben de lijsten en het bewerken. De pagina van een sectie bewaart zijn geschiedenis onder het tabblad {{label connectPage.sections.history}}, en de pagina van een route eindigt met een eigen geschiedenis, een pagina per keer. Een sectie die is verdwenen toont zijn geschiedenis nog steeds, en de wijzigingslink van een activiteit opent hem bij die vermelding. Het [detectielab](../advanced/the-detection-lab/) probeert sectie-instellingen op een kaart uit voordat je ze bewaart.
- **Trainingen** bouwt een opgeslagen krachttraining met een toetsenbord.

Weergaven die je bewaart blijven op de telefoon, dus elke gekoppelde browser ziet ze.

## Grafieken en tabellen als bestanden

Elke grafiek heeft een menu om hem als tabel te bekijken, de CSV op te slaan of een afbeelding op te slaan. Een tabel slaat de kolommen op die je ziet.

## Dingen wijzigen

Bewerkingen die je hier doet worden op de telefoon gedaan. Waar een wijziging kan worden teruggedraaid biedt zijn toast ongedaan maken aan, en `Ctrl Z` draait de laatste terug. Een wijziging heeft de telefoon nodig: is Veloq niet open en voor je neus, dan zegt de pagina dat en wacht hij. Lezen werkt zonder.

## Achtergrondtaken

Bibliotheek toont elke taak die de telefoon draait, onder zijn groep. Elke rij toont de status van de taak, waar hij op wacht en zijn laatste run. Een computer die je met het bewerkingsrecht koppelde krijgt ook de knoppen die de telefoon voor die taak biedt, zoals Pauzeren en Nu uitvoeren. Een back-up of sectierun annuleren vraagt eerst om bevestiging, zoals op de telefoon. Een computer die alleen mag lezen ziet de lijst en geen knoppen.

## Wat op de telefoon blijft

Sommige instellingen worden hier gelezen en op de telefoon gewijzigd: kaarten, de samenvattingskaart en meldingen, en de back-uppagina meldt alleen. Sensoren, opnemen, je account, back-up en herstel en de cache wissen zijn alleen voor de telefoon. Er is geen manier om één activiteit te verwijderen, hier noch op de telefoon buiten een debugpaneel. Hem van de heatmap verbergen, hem buiten een route laten en de hele bibliotheek verwijderen zijn de opties die bestaan.

## Werken zonder de telefoon

Met de kopie aan openen pagina's die al zijn bewaard zonder de telefoon en zeggen ze **Stand van** met de tijd. Een pagina die niet is bewaard zegt dat hij je telefoon nodig heeft. [Een computer koppelen](../linking-a-computer/) zegt hoe je de kopie uitzet.
