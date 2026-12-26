---
title: De tab Inzichten
description: Wat de kaarten bij Inzichten zijn, waarom juist deze en niet andere, en wat te doen als er een je verrast.
sidebar:
  order: 8
translatedFrom: b8543026bf4c6aeddef99db47ff3dad85b078965
claims:
  - says: Insights are chosen by rules in the app from your own library, with no model and no server.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/insights/rank.rs#rank
  - says: The Insights tab has an About insights button whose text changes with the sub-tab.
    proof: src/features/insights/lib/aboutCopy.ts
  - says: The total and the number per kind of card are capped.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/insights/rank.rs#MAX_TOTAL
  - says: A card for a fitness milestone compares the latest estimated FTP with a reading 30 to 112 days earlier, is dated by the day the reading cleared its threshold, and leaves after 28 days.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/derivations/pooled/trends.rs#INSIGHT_STEP_LIFE_DAYS
  - says: A route record needs three attempts.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/records.rs#MIN_ROUTE_RECORD_ATTEMPTS
  - says: Given enough readings, a heart rate variability card is always shown, including when the week shows no clear change.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness.rs#HRV_WORTHWHILE_SPREADS
  - says: Heart rate at a matched pace compares your most recent activities on a section with the ones before them, and needs a number of activities before it gives a direction.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/derivations.rs#EFFICIENCY_COMPARISON_MIN
  - says: The sheet for a section card shows its ranking terms.
    proof: src/features/insights/lib/aboutCopy.ts
---

**{{label insights.title}}** is een korte lijst met dingen die het weten waard zijn over je training deze week. Het is geen feed. Er zijn weinig kaarten, en elk zegt wat hij zag en laat zijn werkwijze zien.

{{walk tab-insights}}

Alles erop wordt uitgerekend door vaste regels op je eigen telefoon. Er is geen model dat naar je gist en geen server die meekijkt. Een regel gaat af of niet.

## Bovenaan

De kop van de lijst toont je geplande training voor vandaag, of voor morgen als vandaag er geen heeft, en je eigen planregels voor de dag. Onder de training telt hij ook de sectierecords die je deze week zette. Je vorm en zijn zone staan op de pagina Fitness en in de Feed. Een klein badge **{{label insights.beta}}** in de hoek staat nog op de tab, omdat de kaarten nog worden afgesteld.

## De kaarten

Je ziet er een paar van, afhankelijk van wat je hebt gedaan:

- **Een sectierecord:** een nieuw record op een sectie die je minstens drie keer hebt gereden of gelopen. De rij zegt van hoeveel inspanningen het de snelste is, en noemt de maand en het jaar van het record dat het versloeg als dat meer dan een jaar geleden was gezet. Een routerecord heeft ook drie pogingen nodig.
- **Hartslag bij een gelijk tempo:** of je hartslag voor dezelfde inspanning is verschoven op een sectie die je vaak doet, uit je laatste paar activiteiten daar tegenover die ervoor. De kaart zegt welke activiteiten hij vergeleek. Hij heeft een goede reeks activiteiten nodig voor hij zegt welke kant het op gaat, en zegt niets als de verandering klein is.
- **Fitness is gestegen sinds je record:** een record dat je een tijd geleden zette, op een dag dat je minder fit was dan nu.
- **Een fitnessmijlpaal:** je geschatte FTP, of je kritische snelheid, is genoeg verschoven om te melden, tegenover een meting van 30 tot 112 dagen eerder. De kaart is gedateerd op de dag dat de meting zijn drempel overschreed en verdwijnt na 28 dagen.
- **HRV:** hoe deze week zich verhoudt tot de vorige. Zodra er genoeg metingen in de week zijn, geeft deze kaart altijd een antwoord, en "geen duidelijke verandering" is een eerlijk antwoord.
- **Deze week tegenover de vorige:** als het verschil groot genoeg is om te tellen.
- **Een sectietrend of een routekaart:** je wordt sneller of langzamer op een stuk waar je steeds op terugkomt.
- **Een sectie veranderd:** de detectie heeft in de afgelopen twee weken een van je secties opnieuw geknipt, gesplitst, samengevoegd, opgelost of vervangen, of een route is in een andere opgegaan of opgelost. De kaart zegt wat er verschoof en, als ze het weet, waarom, en opent dat item in de geschiedenis. Kleine herknipsels en eerste detecties blijven eruit.
- **Krachtbalans en krachtprogressie:** zie [Kracht en de spierkaart](../strength-and-the-muscle-map/).

## Waarom juist deze

Niet elke kaart die afgaat wordt getoond. Elk wordt gescoord op hoe recent hij is, hoeveel inspanningen erachter staan, of hij een getal, een plek en een datum noemt en of hij je met jezelf vergelijkt. De beste paar winnen, en geen enkele soort vult de lijst. Een dag zonder iets te melden toont weinig kaarten. Dat is met opzet.

Tik op een kaart voor het cijfer, zijn geschiedenis en zijn onderliggende gegevens. **{{label insights.howCalculated}}** toont de methode, en een sectiekaart toont ook zijn rangschikkingstermen, zoals **{{label insights.ranking.recency.label}}** en **{{label insights.ranking.improvement.label}}**. **{{label insights.aboutTitle}}** in de kop legt de tab uit waarop je zit.

## Vier subtabs

**{{label insights.title}}** deelt de tab met **{{label insights.strength}}** (zodra je bibliotheek krachtwerk bevat), **{{label trainingScreen.routes}}** en **{{label trainingScreen.sections}}** (zolang routeherkenning aan staat).

[Hoe inzichten worden gekozen](../advanced/how-insights-are-chosen/) geeft de scoring.
