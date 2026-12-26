---
title: Når en strækning eller rute ændrer sig
description: Hvorfor en linje flytter sig, deler sig, slås sammen eller forsvinder, hvorfor det kan tage nogle aktiviteter, og hvordan du læser, hvad der ændrede sig.
sidebar:
  order: 5
translatedFrom: cff8332c0a912a974892fecfe5dcccf3d6278865
claims:
  - says: A line that moves a little sideways, with its ends close to where they were, is redrawn at once. A larger move waits until several activities in a row draw it there.
    proof: modules/veloqrs/rust/tracematch/src/sections/identity.rs#RECUT_SIDEWAYS_M
  - says: A section that is no longer found is dissolved only after the same run of activities, so one activity cannot make it leave.
    proof: modules/veloqrs/rust/tracematch/src/sections/identity.rs#DEFAULT_K
  - says: A longer cut that leaves off more than a set share of a section's activities is separate ground, and splits off.
    proof: modules/veloqrs/rust/tracematch/src/sections/identity.rs#SPLIT_SHED_SHARE
  - says: When two sections turn out to be the same ground, one takes the other over, and a much shorter section does not take a much longer one's ground.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/identity.rs#MERGE_SIZE_RATIO
  - says: A section that left keeps its ground for a number of arrivals, and ground that forms again within it comes back as the same section.
    proof: modules/veloqrs/rust/tracematch/src/sections/identity.rs#TOMBSTONE_HORIZON_STEPS
  - says: A re-cut recalculates the record when the old best time was set over a different extent.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/history.rs#KIND_PR_REBASED
  - says: Putting a stored version back pins it, and the pin stays until the athlete lets go of it.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/history.rs#KIND_REVERTED
  - says: The Sections tab of an activity shows the newest change that names the activity under the section's row, and the changes of sections with no row below the list.
    proof: src/features/activity/components/ActivitySectionsSection.tsx
  - says: A change on an activity opens the section's history at that entry, which stays marked.
    proof: src/features/routes/screens/SectionHistoryCard.tsx
  - says: A section that merged or dissolved keeps its history, and its page points to the section that took over.
    proof: src/features/routes/screens/SectionHistoryCard.tsx
  - says: A route's history records activities joining and leaving, taking in and merging into other routes, splitting and dissolving.
    proof: modules/veloqrs/rust/veloqrs/src/migrations/m20261224_160832_route_history.sql
---

Dine strækninger bliver ikke tegnet én gang og så glemt. Hver ny aktivitet er mere bevis, og nu og da siger beviset, at en linje blev tegnet lidt forkert. Veloq tegner den om og skriver ned hvorfor.

## Hvad der får en strækning til at ændre sig

- **En linje flytter sig.** Nye aktiviteter ligger lidt ved siden af den gamle linje, så linjen tegnes igen hen over dem. Strækningen er den samme strækning på lidt andet terræn.
- **En strækning deler sig.** Et længere snit er kun en omtegning, så længe det beholder strækningens aktiviteter. Når det ville udelade mere end {{fact sections.splitShedPercent}} procent af dem, er det separat terræn og deler sig ud som en strækning for sig.
- **To strækninger slås sammen.** To linjer viser sig at være ét stykke terræn. Den ene overtager, og den anden bliver lagt ind under den. En meget kortere strækning overtager aldrig terrænet fra en meget længere.
- **En strækning forsvinder.** Terrænet holder op med at blive fundet, så strækningen bliver opløst.

Du kan også selv ændre en strækning, og det står også i dens historik. [At rette en strækning](../fixing-a-section/) dækker dem.

## Hvorfor det tager flere aktiviteter

Én mærkelig aktivitet bør ikke tegne dine strækninger om. En linje, der flytter sig op til {{fact sections.sidewaysWaitMetres}} meter til siden, med ender, der flytter sig mindre end {{fact sections.endWaitMetres}} meter, tegnes om med det samme. Alt større venter, til {{fact sections.changeConfirmations}} aktiviteter i træk beder om det. En strækning, der holder op med at blive fundet, bliver først opløst efter den samme række.

Så en ændring dukker op nogle aktiviteter efter det første tegn på den. Synkroniser et bibliotek på én gang, og det ender på de samme linjer som et, der blev synkroniseret én tur ad gangen.

## Hvor en ændring vises

Åbn en aktivitet og tryk på fanen **{{label activityDetail.tabs.sections}}**. En strækning, hvis linje ændrede sig omkring den aktivitet, siger det i én linje under sin række. En strækning uden række på aktiviteten viser sin ændring i kortet **{{label sectionHistory.changesTitle}}** under listen.

Tryk på en ændring for at åbne strækningens **{{label sectionHistory.title}}**. Den post, du kom fra, er markeret, og siden ruller hen til den. Du kan nå den samme side fra strækningens menu.

{{walk activity-section-change}}

En aktivitet var til stede omkring en ændring. Den forårsagede den ikke, så linjen siger, hvad der skete med strækningen, og ikke hvem der gjorde det.

## At læse før og efter, og at fastgøre en linje

Hver post siger, hvad der ændrede sig, og når den kan, hvorfor: enderne sidder nu, hvor de fleste af dine aktiviteter vender om, eller et stykke blev droppet, fordi få aktiviteter dækker det. Under den står de aktiviteter, der kom efter ændringen.

En post for et nyt snit har en knap **{{label sectionHistory.beforeAndAfter}}**. Den tegner den gamle linje og den nye alene på kortet, så du kan se, hvor de skilles. En post med én linje har **{{label sectionHistory.showOnMap}}** i stedet.

Et nyt snit kan flytte rekorden. Når den gamle bedste tid blev sat over en anden udstrækning, regnes rekorden ud igen for strækningens nuværende start og slut, og posten siger det. Rækker af små omtegninger, der intet flyttede, foldes til én dæmpet linje, som [At læse en strækning](../reading-a-section/) beskriver.

**Hvad en fastgørelse holder.** Historikken gemmer versioner af linjen. **{{label sectionHistory.revert}}** sætter én tilbage og spørger først. Strækningen er så fastgjort til den linje, og detekteringen lader den ligge, til du trykker på **{{label sectionHistory.unpin}}**. At løsne den bliver også skrevet i historikken, og detekteringen tegner linjen igen fra da af.

{{walk section-history}}

## Hvor strækninger går hen, når de forsvinder

En strækning, der blev slået sammen eller opløst, bliver ikke slettet. Dens side åbner på dens historik, som siger, hvad der blev af den. En sammenlagt strækning peger på den, der overtog den, og en strækning med en gemt linje kan gendannes. Når terræn dannes igen inden for {{fact sections.returnArrivals}} ankomster efter, at en strækning forsvandt, kommer det tilbage som den samme strækning, med sit navn og sin historik.

Strækninger, som en appopdatering erstattede, gemmes også. De står under **{{label sectionHistory.seeRetired}}** i indstillingerne for ruter og strækninger, og at gendanne én sætter den tilbage, som den var.

{{walk settings-routes-and-sections}}

## Ruter

En rute er en gruppe af hele aktiviteter, så dens ændringer handler om, hvem der er med i den. Dens historik siger, hvornår en aktivitet kom med eller forlod den, hvornår ruten optog en anden rute eller blev slået sammen med en, hvornår en rute delte sig ud fra den, hvornår dens referenceaktivitet flyttede sig, og hvornår den blev opløst. En aktivitet, der kommer med, viser, hvor tæt den matchede. [Sådan matches ruter](../advanced/how-routes-are-matched/) har reglen.

En rute, der blev slået sammen væk, beholder sin historik, og dens side peger på den rute, der optog den. Åbn en rutes historik fra dens side, på samme måde som for en strækning.
