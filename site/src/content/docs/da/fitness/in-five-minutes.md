---
title: Fitness på fem minutter
description: Fitness-fanen, dens fire sider og den ene idé, der forklarer, hvis tal du kigger på.
sidebar:
  order: 2
translatedFrom: aacfcb1cb6d99daf5515c51a1d3348852b293a88
claims:
  - says: The Fitness tab has four pages, Fitness, Calendar, Performance and Trends.
    proof: src/features/fitness/screens/FitnessScreen.tsx
  - says: One range picker serves the Fitness, Performance and Trends pages, and Performance picks one sport of cycling, running and swimming from a row of icons.
    proof: src/features/fitness/components/FitnessSportRow.tsx
  - says: Trends offers an icon for every sport family the library holds, any number of them chosen, none chosen meaning every sport.
    proof: src/features/fitness/components/TrendsSportRow.tsx
  - says: Choosing cycling, running or swimming on Trends puts Performance on that sport's curve, and choosing a sport with no curve leaves Performance as it was.
    proof: src/features/fitness/screens/FitnessScreen.tsx
  - says: On the Fitness page the range picker sits over a strip of the year's days, and pressing or dragging on it selects a day that the fitness and wellness charts read until it is cleared.
    proof: src/features/stats/components/PeriodDayBar.tsx
  - says: Trends opens on a Volume card, a bar a day for a week or a month and a bar a week beyond, stacked by sport, whose average leaves out the bar still running.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/derivations/pooled/totals.rs#volume_spans
  - says: Hours, distance or load is one choice for the Trends page, shared by the Volume card and the year comparison.
    proof: src/features/fitness/screens/FitnessScreen.tsx
  - says: The cards on a page can be hidden or reordered from the screen's edit sheet.
    proof: src/features/fitness/lib/fitnessLayout.ts
  - says: With no intervals.icu and no wellness source, the Fitness tab opens on Calendar.
    proof: src/shared/app/fitnessEntry.ts
  - says: Load, fitness, fatigue and form are intervals.icu's, and a library without intervals.icu has none.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/fitness_series.rs#clear_worked_out_figures
  - says: The Calendar page holds the Week plan card, eight rows a week, Monday to Sunday then Any day, with arrows to step the week and an Open plan row that opens the Plan screen on that week.
    proof: src/features/fitness/components/sections/WeekPlanCard.tsx
  - says: The week plan is kept on the phone and in its backup, and works with no intervals.icu account.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/week_plan/plan_read.rs#build_weeks
---

Fanen **{{label navigation.fitness}}** er der, hvor tallene om *dig* bor, til forskel fra tallene om én enkelt aktivitet. Hvor fit du er, hvor træt, hvordan dine bedste indsatser står i forhold til hinanden, og hvad dine tærskler er.

{{walk tab-fitness}}

## Fire sider

Stryg sidelæns, eller tryk på navnet øverst.

- **{{label fitnessScreen.places.fitness}}** har diagrammet {{label fitnessScreen.fitnessAndFatigue}} og dine velværetrends. [Fitness, træthed og form](../fitness-fatigue-and-form/) fortæller, hvordan du læser det.
- **{{label fitnessScreen.places.calendar}}** er din egen plan for ugen, ugekortet og et år af dage farvet efter, hvor længe du har bevæget dig. [Planskærmen](../the-plan-screen/) gennemgår planen.
- **{{label fitnessScreen.places.performance}}** er din effekt- eller tempokurve. [Kurver og bedste indsatser](../curves-and-best-efforts/) gennemgår den.
- **{{label fitnessScreen.places.trends}}** er det, du har lavet: dit {{label fitnessScreen.volume}} over perioden, træningszoner og i år mod sidste år.

Uden intervals.icu og uden en velværekilde er der ingen fitness at vise, så fanen åbner på **{{label fitnessScreen.places.calendar}}**, som har dine egne totaler.

Én periodevælger (fra en uge op til et år) sætter perioden for Fitness, Performance og Trends på én gang. På Fitness-siden sidder vælgeren over en stribe af årets dage, ét felt for hver, farvet efter hvor længe du har bevæget dig, med den valgte periode tonet bagved. Tryk eller træk på striben for at vælge en dag: fitness- og velværediagrammerne læser så den dag, og **{{label fitnessScreen.clearDay}}** sætter dem tilbage. Kalendersiden har den samme vælger og stribe over sig, så en dag valgt på en af siderne er den dag, begge viser. Ugekortet har sin egen vælger for uge, måned og længere. Performance har en række af tre sportsikoner (cykling, løb og svømning) og navngiver den, du vælger. Indtil du vælger en, tager Veloq den af de tre, du har lavet mest på det seneste, eller du kan sætte **{{label settings.primarySport}}** i Indstillinger. Trends har et ikon for hver slags sport, du har lavet. Tryk på så mange, du vil, eller på ingen for at tælle det hele. Vælger du cykling, løb eller svømning dér, flytter Performance til samme kurve. En sport uden kurve, som et styrkepas, lader Performance stå, hvor den var.

Kortet **{{label fitnessScreen.volume}}** tegner en søjle om dagen for en uge eller en måned og en søjle om ugen, mandag til søndag, for alt længere. Hver søjle er stablet efter sport i sportens farve, så en kombineret uge med cykling og løb viser begge. Vælg en sport i rækken ovenfor, og kun dens søjler bliver, med skalaen tegnet om, så den passer. De to tal over søjlerne er gennemsnittet om dagen eller ugen og periodens total. Gennemsnittet tæller kun søjler, der er slut, så den, der stadig løber, tegnes som omrids og er udeladt. Tryk eller træk hen over en søjle for at sætte dens datoer og tal i de samme to pladser. **{{label stats.hours}}**, **{{label activity.distance}}** eller **{{label metrics.load}}** er ét valg for siden, og årssammenligningen følger det. Styrke har ingen distance, så den parring får et tomt plot, der siger det.

## Din ugeplan

Siden **{{label fitnessScreen.places.calendar}}** har kortet **{{label weekPlan.title}}**, under ugekortet, indtil du ændrer rækkefølgen. Det er den plan, du selv skriver for ugen, i otte rækker: mandag til søndag og så **{{label weekPlan.anyDay}}**. Hver række er én linje høj, tom eller fuld, så kortet aldrig skifter højde, mens data kommer ind. Det rummer planen og intet andet. Det, du har lavet, står på ugekortet under det og på Fitness-siden. At planlægge frem, gå tilbage og tildele det, du har lavet, står på [planlægning af din træning](../planning/).

{{walk fitness-calendar}}

- Tryk på en række med en aktivitet for at åbne dens dag.
- Tryk på en tom række for at tilføje en aktivitet til den dag.
- Brug pilene øverst for at gå til en anden uge.
- **{{label plan.open}}**, nederst, åbner [Planskærmen](../the-plan-screen/) på den uge, kortet viser, med det, du planlagde, ved siden af det, du gjorde.

Planen ligger på din telefon og i dens backup. Den virker uden en intervals.icu-konto, og et Veloq-bibliotek med kun filer, Garmin eller en sundhedskilde har en på samme måde.

Træk ned for at bede om en synkronisering.

## Den ene idé: hvis tal er det

Belastning, fitness, træthed og form er intervals.icu's. Veloq viser dem, som intervals.icu leverer dem, og regner ingen af dem ud selv:

- **Kun intervals.icu.** Alle tal er intervals.icu's.
- **intervals.icu plus andre kilder** (filer, Garmin, telefonens egne optagelser). Fitness, træthed og form er intervals.icu's dage. En aktivitet, som intervals.icu ikke har, har ingen belastning og tilføjer intet til dem.
- **Ingen intervals.icu.** Der er ingen belastning, fitness, træthed eller form. Totaler, kalenderen, kurver, bedste indsatser og velvære er der stadig.

[Hvis tal det er](../whose-number-it-is/) har detaljerne og den korte liste over det, du ikke får uden intervals.icu.

## To ting, der er værd at gøre først

1. Åbn knappen **{{label fitnessScreen.understandingMetrics}}** på diagrammet. Den fortæller, hvad tallene er, og hvor de kommer fra.
2. Tjek dine tærskler. De kommer fra dine kilder, og dine zoner og tiden i hver af dem følger dem. [Tærskler og profil](../thresholds-and-profile/) fortæller, hvor hver af dem kommer fra.

## Detaljerne

Når du vil se metoden bag et tal, giver [de avancerede sider](../#the-detail) regnestykket.
