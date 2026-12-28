---
title: Inde i en aktivitet
description: Kortet bag arket, fanerne på det, statistikkortene og hvor hvert tal kommer fra.
sidebar:
  order: 4
translatedFrom: bae1423468555cf1ca8e32ba2f0eafc8fb8966eb
claims:
  - says: An activity opens as a map with a sheet that rests at Peek, Half or Full, and as one plain page when it has no track.
    proof: src/features/activity/components/ActivityDetailScreenContent.tsx
  - says: The tabs are Charts always, Exercises for strength, Lengths for pool swims, and Route and Sections for activities with GPS when route matching is on.
    proof: src/features/activity/components/ActivityDetailCard.tsx
  - says: Map layers on an activity holds the style, 3D, colour by gradient, and the heatmap, sections and routes around it.
    proof: src/features/maps/components/DetailMapLayers.tsx
  - says: Colour by gradient uses steps at 2, 5 and 10 percent, not a smooth ramp.
    proof: src/features/maps/lib/divergingStep.ts
  - says: The overflow menu in the header holds Edit this screen once the charts have blocks to arrange, as the section, route and fitness screens do.
    proof: src/features/activity/components/ActivityOverflowMenu.tsx
  - says: The stat cards are load, power, heart rate, cadence, speed, new ground, energy and conditions, and a card whose stream is already drawn as a lane is left out.
    proof: src/features/activity/lib/statListLayout.ts
  - says: When critical speed moves, the pace card of that run or swim gives the step, as the power card does for an eFTP step.
    proof: src/features/activity/components/stats/useActivityStats.ts
  - says: The sections tab marks a section on the map on the first tap and opens it on the second.
    proof: src/features/activity/components/ActivitySectionsSection.tsx
  - says: A Where it is row at the foot of the first tab names the places that hold the activity, or the one that needs a look, and opens a list of every place with its status, what it gave and what can be done there.
    proof: src/features/activity/components/ActivityPlaces.tsx
  - says: intervals.icu reads as checked on the day its whole list last named the activity, uploaded on the day it read an upload back, and no longer there from the day the activity left its list.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/places.rs#activity_places
  - says: Under the places the list shows a Changes group of what Veloq recorded about the activity, a day's repeats of one figure folded into the first value before and the last after, and says none have been recorded when it holds none.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/places.rs#changes_read
  - says: When the activity produced a notification, the charts tab shows, under the stat cards, the notification as it was sent and the figures it was judged on.
    proof: src/features/activity/components/ActivityNotificationClaim.tsx#ActivityNotificationClaim
  - says: An activity recorded from a followed plan shows, on its charts tab, one row a step with what it planned and what was done, its time and the plain average in each target's measure, and a step after the end reads Not reached. An activity that kept no step log lists its paired entry's planned steps on their own, and its laps are never lined up with them.
    proof: src/features/activity/components/ActivityPlanSteps.tsx#ActivityPlanSteps
  - says: The Conditions card's temperature is the weather intervals.icu holds for the activity when it has one, and a device sensor reading names the device sensor instead.
    proof: src/features/activity/components/stats/useActivityStats.ts
  - says: The Conditions card's details list the range, strongest gust and direction from the weather series intervals.icu holds, each only when that series is held.
    proof: src/features/activity/components/stats/useActivityStats.ts
---

Tryk på et kort i feedet, så åbner aktiviteten.

{{walk tab-feed}}

## Kortet og arket

Sporet ligger på kortet, og over det er et ark. Arket hviler i tre højder, **{{label maps.sheetStop.peek}}**, halv og fuld, så du kan læse tallene og stadig se, hvor du var. Træk det mellem dem. En aktivitet uden spor, et styrkepas eller en tur på trainer, er én almindelig side.

{{walk activity-sheet}}

På en tablet, eller i et vindue, der er bredt nok, sidder arket ved siden af kortet i stedet for over det.

De tre prikker i headeren rummer aktivitetens handlinger. **{{label layout.editTitle}}** åbner editoren for diagrammer, statistikkort og zoner, når diagrammerne har blokke at arrangere. Se [gør skærmene til dine](../making-the-screens-yours/).

## Kortets knapper

**{{label maps.layers}}** rummer det, kortet tegner:

- kortstilen, lys, mørk eller satellit
- 3D-terræn
- **{{label maps.colorByGradient}}**, når aktiviteten har højde. Den farver sporet i trin: fladt op til 2 procent, så 2 til 5, 5 til 10 og over 10, koldt for nedad og varmt for opad <!-- figure: the step edges in maps/lib/divergingStep.ts -->
- **heatmappet**, **strækninger** og **ruter** omkring denne aktivitet. Alle tre starter slået fra, og Veloq husker dit valg hver for sig for aktivitets-, strækninger og rutekort.

{{walk activity-layers}}

Ved siden af er en knap til kortet i fuld skærm og et kompas, der dukker op, når du drejer eller vipper kortet. Tryk på en strækning eller den matchede rute på kortet, og dens fane åbner, med arket løftet fra den laveste højde.

Den stil, 3D eller det kamera, du forlader en aktivitet med, bliver gemt for den aktivitet. Forlader du 3D efter at have flyttet kameraet, bliver feedbilledet tegnet om ud fra det, med en fortryd.

## Fanerne

- **{{label activityDetail.tabs.charts}}** er der altid. Se [læs diagrammerne](../reading-the-charts/).
- **Exercises** er den første fane for et styrkepas.
- **Lengths** er til en svømmetur i bassin: en tabel pr. svømmeart og hver eneste længde.
- **{{label activityDetail.tabs.route}}** sammenligner denne aktivitet med dine andre på samme rute, eller siger, at der endnu ikke er noget match. Under den viser **{{label routeHistory.changesTitle}}** hver ændring af en rute, der nævner denne aktivitet, som at slutte sig til en rute eller at den rute, den blev tegnet ud fra, flytter sig, med det match, da den sluttede sig til. En rute, der siden er smeltet sammen, viser stadig sine ændringer. Tryk på en for at åbne den i den rutes historik.
- **{{label activityDetail.tabs.sections}}** har et kort for hver strækning, aktiviteten krydser, hver med et lille diagram over dine tider. Øverste linje tæller rekorder, hurtigere og langsommere, og siger så, hvor mange strækninger der ændrede sig, at ingen gjorde, eller at den stadig tjekker. Tryk en gang på et kort for at markere den på kortet og igen for at åbne den. Stryg et kort væk for at fjerne det fra denne aktivitet, med en fortryd. Når en strækningens linje er klippet om, eller dens rekord flyttede sig omkring denne aktivitet, siger kortet det i én linje under diagrammet. Tryk på linjen for at åbne strækningens historik ved den post. Under kortene samler **{{label sectionHistory.changesTitle}}** de ændringer, der ikke har noget kort over sig, som en strækning, der siden er forsvundet, med årsagen og rekorden. Den siger, hvor aktiviteten var omkring ændringen, aldrig at den forårsagede den.

Rute- og strækningsfanerne vises for aktiviteter med GPS, og kun når rutematchning er slået til. Se [ruter og strækninger](../../routes-and-sections/).

## Hvorfor du fik en notifikation

En aktivitet, der gav en notifikation, viser under statistikkortene på sin diagramfane **{{label activity.notificationClaim.title}}**. Den rummer notifikationen, som den blev sendt, og de tal, den blev bedømt på: din tid på en strækning mod tiden, der skulle slås, eller wattene i et tærsketrin. Hvis rutematchet ikke var faldet på plads, da notifikationen blev sendt, står det der. En aktivitet, der ikke gav nogen, viser ingenting.

## Planen, den fulgte

En aktivitet, Veloq optog, mens den fulgte en plan, viser **{{label activityDetail.planSteps.title}}** på sin diagramfane, én række pr. trin i planens rækkefølge. **{{label activityDetail.planSteps.planned}}** er trinnets tid eller distance og dets mål, som planen skrev det. **{{label activityDetail.planSteps.done}}** er, hvor længe trinnet varede, og det rene gennemsnit af strømmen i målets mål: watt, puls eller tempo. Et trin, optagelsen aldrig nåede, står som **{{label activityDetail.planSteps.notReached}}**. Intet bliver scoret, afkrydset eller farvet.

Kun en optagelse, der fulgte sine trin, ved, hvor hvert af dem lå. Enhver anden aktivitet med en planpost med trin viser en anden liste **{{label activityDetail.planSteps.title}}** med kun postens planlagte trin, hver med sin tid eller distance, og dens omgange bliver i deres egen liste. Ingen række forbinder et trin med en omgang, heller ikke når antallene tilfældigvis passer.

## Statistikkort

Under diagrammerne sidder kort for træningsbelastning, effekt, puls, kadence, fart eller tempo, nyt land, energi og forhold. Et kort vises, når aktiviteten har tallet, og et udelades, når dets datastrøm allerede er et spor i diagrammet. Tryk på et kort for arket bag det: maksimum, de tal, der hører til, og for puls hvilepulsen og variabiliteten den dag.

En løbe- eller svømmetur, der flyttede din kritiske fart, viser trinnet på sit tempokort i stedet for maksimum: **{{label statsScreen.criticalSpeed}}**, det tempo, den nåede, og de sekunder, den flyttede tempoet. En cykelaktivitets eFTP-trin vises på samme måde på dens effektkort. Et trin, der lader det viste tempo uændret, vises ikke. Et fald vises, som det er.

Nogle af dem siger, hvor de kom fra:

- **Needs intervals.icu** står, hvor pulsrestitution, belastning eller vejr ville stå, for en aktivitet, intervals.icu ikke har leveret.
- **New ground** er andelen af de kortfelter, du berørte, som ingen tidligere aktivitet havde. Se [nyt land](../../maps-and-charts/advanced/new-ground/).
- **{{label activity.stats.conditions}}** giver temperaturen fra det vejr, intervals.icu har for aktiviteten, og kortet nævner intervals.icu. Detaljerne giver spændet for temperatur og følt temperatur, vindens spænd, det kraftigste vindstød og den retning, vinden kom fra, som {{label activity.stats.temperatureRange}}, {{label activity.stats.feelsLikeRange}}, {{label activity.stats.windRange}}, {{label activity.stats.strongestGust}} og {{label activity.stats.windFrom}}, læst fra de vejrserier, intervals.icu har. En række vises kun for en serie, der findes. En sensormåling er din enheds egen, og kortet kalder den **{{label activity.stats.deviceSensor}}**.

## Hvor den er

Nederst på den første fane, diagrammerne eller et styrkepas' øvelser, sidder én række: **{{label activity.places.title}}**. Den viser **{{label activity.places.thisPhone}}** og hver tjeneste, der har aktiviteten, eller den ene ting, der er værd at kigge på, som **{{label activity.places.status.notUploaded}}**.

{{walk activity-places-row}}

Tryk på den for hele historien.

{{walk activity-places-sheet}}

Listen har én linje pr. sted, og hvert sted påstår kun det, Veloq har set:

- **{{label activity.places.onThisPhone}}** er dit bibliotek. Den siger, hvornår den originale fil er gemt, og hvornår Veloq selv optog aktiviteten.
- **intervals.icu** er tjekket den dag, hele dens liste sidst nævnte aktiviteten, uploadet den dag, den læste en upload tilbage, eller ikke længere der fra den dag, Veloq opdagede, at den var gået ud af listen. En kopi under en anden konto siger intet om nu.
- **Garmin** er læst den dag, Veloq læste det. En aktivitet, intervals.icu fik fra Garmin, siger, at den kom fra Garmin, hvilket ikke er det samme som at være i Garmin i dag.
- **{{label activity.places.watch.name}}** er et Garmin-ur på et kabel, læst den dag, Veloq læste det, eller nu, mens det sidder i. Se [Et Garmin-ur på et kabel](../../sources/garmin-watch-cable/).
- **Health Connect**, **Apple Health** og **{{label activity.places.files}}** siger, hvornår de blev læst.

Under hvert sted står det, det gav, som kortet, diagrammerne, omgangene eller sættene. Et sted, der intet gav, bliver ikke tilskrevet noget, så puls nævnes kun, når en kilde blev registreret for den.

Under stederne viser **{{label activity.places.changes.title}}**, hvad Veloq lagde mærke til ændrede sig, de nyeste først, hver med sin dag og hvorfor. Et tal, der flyttede sig, viser den gamle værdi og den nye og siger, om intervals.icu sendte en ny værdi, Veloq målte den igen, eller en sammenføjet fil gav en fuldere optegnelse. En kilde, aktiviteten forlod, siger hvorfor aktiviteten blev. Flere ændringer af ét tal på én dag vises som én linje. Med intet registreret siger gruppen **{{label activity.places.changes.none}}**, hvilket ikke påstår, at intet nogensinde har ændret sig.

Fra listen kan du åbne aktiviteten på intervals.icu, uploade eller prøve igen med en optagelse, Veloq lavede, forbinde Garmin eller afpare et løft. Enhver aktivitet, hvis fil Veloq beholdt, også en import, kan også uploades til intervals.icu og uploades igen, når intervals.icu ikke længere har den. Intet uploades, før du trykker.

Hvis en del af en aktivitet ikke kunne læses, siger en besked hvilken del, sporet eller datastrømmene.

## En aktivitet, du ikke kan åbne

En aktivitet, der er fjernet, åbner en side med dens navn, sport, dag og distance og den dag, den forsvandt. Den siger hvorfor, når den ved det: den forlod intervals.icu, den blev slettet i det sundhedslager, den kom fra, eller du fjernede den i Veloq. Der er ingen gentagelse, for der er intet tilbage at hente.

Hvis en aktivitets gemte detaljer er beskadiget, og der ikke er nogen kopi tilbage at genopbygge dem fra, siger siden det, med den dag, Veloq opdagede det. Veloq prøver først sine kopier, så du ser kun dette, når de er brugt op.
