---
title: Ruter og strækninger på fem minutter
description: Hvad ruter og strækninger er, hvor du finder dem i appen, og de to ting, det er værd at gøre først.
sidebar:
  order: 2
translatedFrom: 47d53dadff5eb30927239508013bf2c08ddb8f59
claims:
  - says: A route needs at least the minimum length, and its length must be close to the others in its group.
    proof: modules/veloqrs/rust/tracematch/src/grouping.rs#min_route_distance
  - says: A section needs at least the minimum number of visits, a shorter stretch needs more of them, and a large library needs one more.
    proof: modules/veloqrs/rust/tracematch/src/sections/unified.rs#required_visits_for_length
  - says: Detection runs on the phone, and settings let you switch route matching off.
    proof: src/i18n/locales/en-GB.json#routeMatchingOff
  - says: The Climb control on Sections offers one measure at a time, total climb or average grade, and choosing the other clears the band set.
    proof: src/features/routes/components/NarrowingPanel.tsx
  - says: A section's total climb is the figure its row prints, the loss of a descent, the gain of a climb, and none under the least the row prints.
    proof: modules/veloqrs/rust/veloqrs/src/sections/mod.rs#shown_elevation
  - says: A route's climb is the climb of its representative activity, and a route whose activity is under a kilometre has no climb per kilometre.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/routes_screen.rs
  - says: A section or route with no figure for the measure chosen is left out while a band of that measure is set.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/routes_screen.rs
  - says: Sections and routes share one narrowing panel, opened from the filters button on each list.
    proof: src/features/routes/components/NarrowingPanel.tsx
  - says: With the panel shut, each set filter is a chip that removes only itself, and clear all appears once two are set.
    proof: src/features/routes/components/CatalogueListHeader.tsx
  - says: Within keeps the sections and routes within 5, 10, 25 or 50 km of you, and asks for your location first.
    proof: src/features/routes/lib/routesScreenQuery.ts#WITHIN_KM_STEPS
---

Åbn **{{label settings.routesAndSections}}** under Indstillinger for at se, hvad Veloq har fundet. Alt på denne side kommer fra aktiviteter, du allerede har synkroniseret.

{{walk settings-routes-and-sections}}

## Ruter

En rute er en gruppe aktiviteter, der fulgte samme vej. To aktiviteter hører til samme rute, når de overlapper med mindst {{fact matching.minMatchPercent}} procent, ligger inden for {{fact matching.lengthDifferencePercent}} procent af hinandens længde og hver især er mindst {{fact matching.minRouteMetres}} meter lange. Retningen er ligegyldig. Søndagsrunden kørt med uret og den anden vej rundt er én rute.

Knappen **{{label narrow.climb}}** indsnævrer listen efter stigning, ét mål ad gangen. **{{label narrow.climbTotal}}** beholder de ruter, hvis repræsentative aktivitet steg inden for intervallet, i meter, eller fod med imperiale enheder. **{{label narrow.climbPerKm}}** beholder dem, hvor stigningen delt med aktivitetens længde ligger inden for det, i meter per kilometer, eller fod per mile med imperiale enheder. En aktivitet under en kilometer har intet tal per kilometer, så dens rute bliver udeladt, mens det interval er sat. En rute uden stigning bliver udeladt, så længe et stigningsinterval er sat. Når du vælger det andet mål, ryddes det interval, du havde sat.

Tryk på **{{label routes.filters}}** for at åbne indsnævringspanelet. Knapperne **Within**, fra fem til halvtreds kilometer, beholder de ruter, der ligger inden for den afstand, du vælger, regnet fra hvor du er. De kræver din lokation, og indtil du tillader den, spørger panelet om den. **{{label narrow.usualTime}}** beholder de ruter, du plejer at køre inden for et tidsinterval. **{{label narrow.months}}** beholder de ruter, du kører i de måneder, du vælger, i en hvilken som helst kombination af de tolv. **{{label narrow.length}}** beholder ruter inden for et længdeinterval. Stigning, længde, sædvanlig tid og måneder åbner ét ad gangen.

Når panelet er lukket, vises hvert indstillet filter som en chip over listen. Tryk på chippens kryds for kun at fjerne det ene filter. **{{label narrow.clearAll}}** fjerner dem alle, når to eller flere er sat.

{{walk insights-routes}}

## Strækninger

En strækning er et stykke vej, som flere af dine aktiviteter deler. Veloq har brug for flere besøg på et stykke, før det kaldes en strækning. Jo kortere stykket er, jo flere besøg kræver det, fra {{fact sections.visitTiers.visits4}} for et langt stykke til {{fact sections.visitTiers.visits1}} for et kort, og et bibliotek med mere end {{fact sections.visitTiers.libraryOver}} aktiviteter kræver {{fact sections.visitTiers.libraryExtra}} mere. Tabellen står i [sådan findes strækninger](../advanced/how-sections-are-found/).

Hver strækning beholder ét ægte spor: den linje, én af dine egne aktiviteter fulgte. Det er aldrig et gennemsnit af flere aktiviteter.

Knappen **{{label narrow.climb}}** indsnævrer listen efter stigning, ét mål ad gangen. **{{label narrow.climbTotal}}** bruger det tal, hver række viser: stigningen for en strækning, der stiger, nedstigningen for en, der falder, og den største af de to for en, der ikke gør nogen af delene. Det er i meter, eller fod med imperiale enheder. **{{label narrow.climbGrade}}** bruger strækningens gennemsnitlige hældning i procent, med fortegn, så en nedstigning har en negativ hældning. En strækning uden tal for det valgte mål bliver udeladt, mens et interval for det er sat, og når du vælger det andet mål, ryddes det interval, du havde sat. Metriske eller imperiale enheder følger indstillingen i [visning, enheder og sprog](../../activities-and-the-map/display-units-and-language/).

Tryk på **{{label routes.filters}}** for at åbne det samme indsnævringspanel, som ruterne bruger. Knapperne **Within**, fra fem til halvtreds kilometer, beholder de strækninger, der ligger inden for den afstand, du vælger, regnet fra hvor du er, og kræver din lokation. **{{label narrow.faster}}** og **{{label narrow.slower}}** beholder de strækninger, hvis seneste 3 gennemkørsler bevægede sig den vej med mere end strækningens egen spredning, når den har seks gennemkørsler. Kun den ene af de to kan være sat. Noten under dem lyder: {{label narrow.trendNote}}. **{{label narrow.kindAll}}**, **{{label narrow.kindClimbs}}** og **{{label narrow.kindDescents}}** beholder alle strækninger, kun dem der stiger, eller kun dem der falder. **{{label narrow.lastDone}}** beholder de strækninger, du har kørt inden for de sidste 7, 30, 90 eller 365 dage. Stigning, længde og sidst kørt åbner ét ad gangen.

Når panelet er lukket, vises hvert indstillet filter som en chip over listen. Tryk på chippens kryds for kun at fjerne det ene filter. **{{label narrow.clearAll}}** fjerner dem alle, når to eller flere er sat.

{{walk insights-sections}}

## To ting, det er værd at gøre først

1. Åbn en strækning, du kører ofte, og se på dens bedste indsatser. Det er den hurtigste måde at se, hvad siden er til.
2. Giv den et navn, du kan genkende. Omdøb findes på strækningens side.

## Når det ser forkert ud

En strækning, der er for lang, for kort eller har slugt en parkeringsplads, kan rettes i hånden. Se [at rette en strækning](../fixing-a-section/). Hvis hele kortet ser forkert ud, er indstillingerne stedet at begynde, og [justering](../advanced/tuning/) fortæller, hvad hver af dem gør.

Hvis du slår rutematching fra under Indstillinger, holder Veloq op med at gruppere aktiviteter. Det, den allerede har fundet, bliver, hvor det er.
