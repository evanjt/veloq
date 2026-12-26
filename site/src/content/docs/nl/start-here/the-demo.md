---
title: De demo
description: Een voorbeeldbibliotheek om rond te kijken voordat je ergens inlogt, en hoe je hem weer verlaat.
sidebar:
  order: 3
translatedFrom: 77d39d5a8a610824cb27401eb505d4805e68c229
claims:
  - says: The demo is seeded from sample activities bundled in the app, with no credential and no network to a provider.
    proof: src/shared/app/seedDemoEngine.ts
  - says: Nothing from the demo is kept, and leaving it returns you to the sign-in screen.
    proof: src/features/settings/components/DemoLeaveSection.tsx
  - says: The demo never uploads.
    proof: src/shared/app/source/writeBack.ts
  - says: The demo sends no notifications.
    proof: src/shared/app/source/sessionNotify.ts
  - says: Starting the demo over a library that holds real activities asks first, because it deletes that library.
    proof: src/features/auth/lib/accountChange.ts
---

Nog niet klaar om een login of een berg bestanden uit handen te geven? **{{label login.tryDemo}}** opent een bibliotheek met voorbeeldactiviteiten, met kaarten, grafieken, fitnesscijfers en een geplande agenda ingevuld, zodat de schermen iets te tonen hebben.

De activiteiten zijn voorbeeldgegevens die in de app zitten, niet van een account. Ze zijn gedateerd ten opzichte van vandaag, dus de feed ziet er recent uit wanneer je hem ook opent.

## Wat de demo is, en wat niet

Het is een manier om de app te zien. Hij gebruikt geen account en praat met geen enkele aanbieder. Hij uploadt nooit iets en stuurt geen meldingen. Er wordt niets van bewaard: de app sluiten maakt er een einde aan.

Het is geen zandbak voor je eigen gegevens. Heb je al een bibliotheek met echte activiteiten op de telefoon, dan vraagt het starten van de demo eerst om bevestiging, want hij vervangt die bibliotheek. Zeg je nee, dan verandert er niets.

Zolang hij draait, markeert een banner **{{label demo.banner}}** hem, met een knop **{{label settings.leaveDemo}}** voor als je zover bent.

## Verlaten

Open **{{label settings.account}}**, de bovenste rij van de tab Instellingen. De laatste kaart op die pagina is **{{label settings.leaveDemo}}**. Hij vraagt één keer om bevestiging en brengt je dan terug naar het inlogscherm.

{{walk settings-account-leave-demo}}

Vanaf daar werkt [elke manier om binnen te komen](../ways-in/). Inloggen over de demo heen ruimt de voorbeeldactiviteiten stilletjes op.
