---
title: Find en aktivitet
description: Søg på navn, indsnævr efter dato, distance, varighed, stigning, sport og label, og hvad du gør, når intet passer.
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

Tryk på søgefeltet øverst i feedet: det åbner filtrene og tager imod et navn. Begge dele virker på hele biblioteket på din telefon, ikke kun på den del, du har scrollet igennem.

{{walk tab-feed}}

## Søg

Feltet matcher en aktivitets navn eller dens sport. Store og små bogstaver, accenter og ekstra mellemrum er ligegyldige, så med store bogstaver finder du stadig et navn med små. Sporten tæller også: en søgning på åbent vand finder svømmeturene. Når feltet får fokus, åbner filtrene. Når du sender et navn, lukker de, og navnet bliver stående som en chip. Når du lukker søgningen, ryddes navnet, og filtrene lukker.

## Filtre

Panelet sidder fast over listen, mens det er åbent.

{{walk feed-filter-panel}}

- **Sportschips**, som cykel, løb, vand, gang og styrke.
- **Fire knapper**, Date, Distance, Duration og Climb, to og to på en telefon. Et tryk viser knappens bjælke nedenunder og skjuler en eventuel anden, og endnu et tryk skjuler den. En knap, hvis filter er sat, er fremhævet. Hver bjælke har to håndtag. Lad begge stå i enderne, og den filtrerer intet. Datobjælken har genveje til de sidste 90 dage, i år og sidste år.
- **Climb** giver et valg mellem Total og Per km (Per mile ved imperiale enheder) over én bjælke. Total er de samlede højdemeter. Per km deler stigningen med distancen i kilometer, så en aktivitet under en kilometer, eller uden distance eller stigning, har ingen værdi og bliver udeladt, mens den er sat. Begge kan sættes, og de kombineres. Knappen er der ikke, hvis ingen aktivitet i biblioteket har en stigning, og søgningen i din intervals.icu-konto tilbydes ikke, mens et stigningsinterval er sat.
- **Labelchips**, mest brugte først. Se [redigér en aktivitet](../editing-an-activity/) for, hvor labels kommer fra.

Forskellige slags filtre lægges sammen: en løbetur, og over ti kilometer, og sidste år. Chips af samme slags er alternativer: vælger du to sportsgrene, vises begge.

Når panelet er lukket, vises hvert aktivt filter som en chip, du kan fjerne, med et antal for det, der matchede.

## Intet fundet

Feedet siger, hvilke filtre det brugte, og tilbyder **{{label common.clearFilters}}**.

## Når telefonen ikke har den

Hvis listen er udtømt, og du har skrevet et navn eller sat et datointerval, dukker **{{label feed.remote.offer}}** op. Den spørger intervals.icu, viser det, den finder, under en egen overskrift, og et tryk på en henter den og åbner den. Det kræver en tilsluttet intervals.icu-konto. intervals.icu begrænser, hvor mange en navnesøgning giver, og appen siger til, når det sker.

Kortet har sine egne filtre, beskrevet i [kortet](../the-map/).
