---
title: Kracht en de spierkaart
description: Wat de tab Kracht toont, hoe je de spierkaart, balans en progressie leest en hoe je een set herstelt die het horloge fout had.
sidebar:
  order: 9
translatedFrom: 3b6cde607c75ae6edf3e58c9d57ccf6c6d7136c1
claims:
  - says: Sets come from the file of a strength activity, or from a session recorded in Veloq, and only active sets count.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/strength/mod.rs
  - says: There are fifteen muscle groups.
    proof: modules/veloqrs/rust/veloqrs/src/strength/muscles.rs#MUSCLES
  - says: A set counts one for each primary muscle and half for each secondary muscle.
    proof: modules/veloqrs/rust/veloqrs/src/strength/aggregate.rs
  - says: Balance compares quadriceps with hamstrings, chest with upper back, and biceps with triceps.
    proof: modules/veloqrs/rust/veloqrs/src/strength/aggregate.rs#BALANCE_PAIRS
  - says: A pair with too few weighted sets in total is not judged.
    proof: modules/veloqrs/rust/veloqrs/src/strength/aggregate.rs#MIN_BALANCE_SIGNAL
  - says: Estimated one-rep max is for sets of one to ten repetitions only.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/strength.rs#estimated_one_rep_max
  - says: A set can be reassigned to another exercise, and reverted.
    proof: src/features/strength/hooks/useCorrectExercise.ts
  - says: Equipment holds bars, plates and fixed weights, and is shared and imported as a file.
    proof: src/app/strength-equipment.tsx
---

Onder **{{label insights.title}}** verandert de tab **{{label insights.strength}}** je sets in een plaatje van waar het werk naartoe gaat. Hij verschijnt zodra je bibliotheek krachtsessies bevat.

{{walk insights-strength}}

Kies een periode, van een week tot zes maanden. Sets komen uit het bestand van een krachtactiviteit (van een horloge, bijvoorbeeld), of uit een sessie die je in Veloq opnam. Alleen werksets tellen. Rust, warming-ups en cooldowns niet.

## De spierkaart

Een lichaam, voor en achter, gearceerd naar hoeveel werk elk van 15 spiergroepen deed. Hoe donkerder de tint, hoe meer. De tinten zijn relatief aan je drukste spier in de periode, dus de kaart toont waar het werk heen ging, niet of het genoeg was.

Tik op een spier, of houd ingedrukt en sleep over de kaart, om hem te lezen en te zien welke oefeningen hem raakten.

De spieren die een oefening traint komen uit de eigen tabel van Veloq naar oefeningstype. Een achterste squat telt bijvoorbeeld als quadricepsoefening. Het is een richtlijn, geen scan. Het getekende lichaam volgt het geslacht in je profiel.

## Gewogen sets

Een set telt volledig voor de hoofdspier die hij traint, en half voor elke hulpspier. Een bankdrukken is een borstset en een halve set elk voor de triceps en schouders. Herhalingen en volume worden op dezelfde manier gehalveerd, zodat een oefening nooit dubbel telt.

## Balans

**{{label insights.strengthBalance.volumeSplit}}** zet de ene kant van een paar tegenover de andere: quadriceps tegenover hamstrings, borst tegenover bovenrug, biceps tegenover triceps. Het zegt hoe scheef het volume ligt: dichtbij, de moeite van het bekijken waard, ver ernaast of **{{label insights.strengthBalance.oneSided}}**. Het noemt nooit een kant beter. Heeft een paar nauwelijks sets tussen de twee kanten, dan wordt het weggelaten in plaats van op ruis beoordeeld.

## Progressie

Welke periode je ook koos, progressie kijkt naar de laatste vier weken. Hij zet het gemiddelde van de meest recente twee weken tegenover de twee ervoor. Een verschuiving van 15 procent of meer wordt getoond als omhoog of omlaag.

## Eén oefening

Tik op een oefening voor je beste set, je geschatte eenherhalingsmaximum, je beste volume, het eenherhalingsmaximum in de tijd en elke sessie. Het eenherhalingsmaximum is een schatting uit sets van één tot tien herhalingen, dus een set van twintig voedt hem niet.

## Als het horloge het fout had

Open de activiteit en dan **{{label activityDetail.tabs.exercises}}**. Selecteer de sets die een verkeerde naam kregen, tik op **{{label strength.changeExercise}}** en kies de juiste. **{{label strength.revertCorrection}}** zet het terug.

Bij een lift die je in Veloq opnam met een horloge dat meeliep, toont een set waarvan de herhalingen of het gewicht afwijken van het bestand van het horloge de cijfers van het horloge eronder. Tik erop om ze over te nemen. Tot je dat doet, houdt de set wat je noteerde.

## Materiaal

Neem je krachtsessies op in Veloq, dan neemt **{{label strength.equipment.title}}** (onder Opnemen, dan Krachtinstellingen) je stangen, schijven en vaste gewichten aan. Tijdens het opnemen zegt Veloq dan wat je aan elke kant van de stang moet leggen.

## De details

[Krachtcijfers](../advanced/strength-figures/) heeft de sommen, en de kaarten bij Inzichten staan in [De tab Inzichten](../insights/).
