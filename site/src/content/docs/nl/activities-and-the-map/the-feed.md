---
title: De feed
description: De lijst met activiteiten op de eerste tab, de kaart bovenaan en wat elke kaart draagt.
sidebar:
  order: 2
translatedFrom: 1cd69f223b018efff1cce8e9621aa9fd0f9151ff
claims:
  - says: The feed lists activities newest first, loads more as you scroll, and syncs when you pull down.
    proof: src/features/home/components/FeedScreen.tsx
  - says: A card shows a map picture, the sport, name and date, then distance, moving time and elevation, a bar of time in zones, then average pace for a run, walk, hike or swim, and load, average heart rate and average power.
    proof: src/features/activity/components/ActivityCard.tsx
  - says: Holding a card opens a menu with details, share, edit card stats, map style, 3D terrain and reset.
    proof: src/features/activity/components/ActivityCardContextMenu.tsx
  - says: The summary card shows one main figure with a sparkline and up to four smaller ones, chosen in Settings.
    proof: src/features/settings/stores/summaryCardPreferences.ts
  - says: A library with no fitness source leads with the week's time, the week's activity count and weight, with no line, and the card is hidden when the library is empty too.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/summary_card_choice.rs
  - says: An activity with no GPS gets a compact card with no map, and a strength session gets a muscle card.
    proof: src/features/activity/components/ActivityCard.tsx
---

De tab **{{label navigation.feed}}** is waar Veloq opent. De nieuwste eerst, zover terug als je hebt gesynchroniseerd.

{{walk tab-feed}}

## De lijst

Scroll en oudere activiteiten laden erbij. Trek omlaag en Veloq synchroniseert. De opnameknop gaat uit de weg als je omlaag scrolt en komt terug als je omhoog scrolt.

## De samenvattingskaart

Bovenaan staat een kaart met één hoofdcijfer en een lijn waar je een vinger langs kunt slepen. De kleine knop rechtsboven toont de periode: 1W, 1M, 3M, 6M of 1Y. Tik erop om naar de volgende te gaan, en 1Y gaat terug naar 1W. Hij opent op 1M. Onder de lijn van de kaart staan maximaal vier kleinere cijfers. Tik op een cijfer en de grafiek ervan opent. Welke cijfers je ziet kies je zelf in **{{label settings.summaryCard}}**, onder Instellingen. <!-- figure: the period list in TIME_RANGES, shared/app/constants.ts -->

{{walk settings-summary-card}}

Heeft geen van je bronnen hartslagvariabiliteit, rusthartslag of gewicht, dan worden die cijfers weggelaten in plaats van leeg getoond.

Een bibliotheek zonder fitnessbron heeft niets te tekenen. Dan staat op de kaart de tijd van de week voorop, in uren en minuten, met het aantal activiteiten van de week en je gewicht ernaast, zonder lijn. Een week zonder activiteit staat als 0 min. Zonder fitness en met een lege bibliotheek is de kaart verborgen. Kies je onder **{{label settings.summaryCard}}** een eigen hoofdcijfer, dan geldt jouw keuze.

## Een kaart

Elke activiteit is één kaart:

- een plaatje van de track, of niets als er geen gps is, en dan een kleinere kaart;
- de sport, de naam en de datum, en de naam van de bron als die niet van intervals.icu kwam;
- afstand, bewegingstijd en hoogte. Een cijfer dat nul is wordt weggelaten;
- een balk met de tijd die je in elke zone doorbracht, tot zeven, op vermogen waar de sport dat heeft en anders op hartslag;
- bij hardlopen, wandelen, trektochten en zwemmen eerst het gemiddelde tempo, dan belasting, gemiddelde hartslag en gemiddeld vermogen.

Op een kaart kunnen twee chips staan. De ene zegt dat je een record op een route zette, of hoever je achter je beste lag. De andere zegt dat een sectie erop een record of een verbetering is. Tik op een van beide om dat deel van de activiteit te openen.

Een krachttraining krijgt een kaart met getrainde spieren in plaats van een kaart. Een download die mislukte zegt dat op de kaart, met een knop om het opnieuw te proberen.

## Houd een kaart ingedrukt

Een kaart ingedrukt houden opent een menu: details bekijken, delen, de cijfers van de kaart bewerken, een kaartstijl kiezen voor alleen die activiteit, 3D-terrein schakelen en alles terugzetten naar de standaard. Delen staat er alleen als intervals.icu de activiteit een naam gaf, en wat het deelt is de link naar die pagina.

## De eerste keer starten

Met niets in de bibliotheek zegt de feed waarop hij wacht: de eerste download, een aanmelding, een gepauzeerde synchronisatie, of dat er nog niets is. Elk daarvan heeft een knop voor de volgende stap.

## Wat de feed niet heeft

Er is geen kalender op de feed. De geplande training van vandaag staat op de eerste pagina van Inzichten, en de kalender van het jaar staat bij Fitness. Er is ook geen totalenrij, alleen een aantal terwijl je filtert. Zie [een activiteit zoeken](../finding-an-activity/).
