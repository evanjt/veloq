---
title: At planlægge din træning
description: Planlæg denne uge eller en hvilken som helst anden, se tilbage, tildel det, du gjorde, til det, du planlagde, og få en påmindelse hver morgen. Ingen intervals.icu-konto nødvendig.
sidebar:
  order: 9
translatedFrom: a6933bf07798a3b2c83b864a2aba8d9557f4d472
claims:
  - says: The plan is kept on the phone, held in every backup and needs no intervals.icu account.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/week_plan/plan_read.rs#build_weeks
  - says: Weeks lists the weeks of the plan, earlier and later, and a week opens from it.
    proof: src/features/plan/screens/PlanWeeksView.tsx
  - says: A race has its own sheet, and Weeks can show the weeks before it.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/week_plan/race.rs
  - says: Assigning past weeks lists past sessions and races that no activity answers, and assigns only what the athlete ticks.
    proof: src/features/plan/screens/PlanAssignScreen.tsx
  - says: An activity's page can add the activity to an entry, change its entry, or start a new entry from it.
    proof: src/features/fitness/lib/activityPlan.ts
  - says: Saving weeks as a plan and using a plan only add, and never change a week already written.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/week_plan/plan_use.rs#use_plan
  - says: The Share the plan sheet writes a calendar file or a spreadsheet for the days chosen.
    proof: src/features/plan/screens/PlanShareSheet.tsx
  - says: A workout file is read and shown before anything is added to the plan.
    proof: src/features/plan/lib/workoutFile.ts
  - says: The daily reminder holds one notification a day for each of the next 14 days, none for a day with nothing planned.
    proof: src/features/settings/lib/planReminder/planReminder.ts
  - says: The Plan widget keeps the coming week on the phone and picks today by the phone's date.
    proof: modules/veloqrs/rust/veloqrs/src/widget_snapshot/plan.rs#shown
---

En plan i Veloq er din. Skriv den på telefonen, ret den, når ugen går skævt, og læg det, du gjorde, ved siden af det, du ville gøre. Det hele virker uden en intervals.icu-konto. Har du en, kan planen også holdes i trit, og det er et valg, du træffer senere, som står til sidst.

## Din første uge

Åbn fanen Fitness og gå til siden Kalender. Kortet **{{label weekPlan.title}}** er ugen. Tryk på **{{label weekPlan.add}}** på en dag, fx tirsdag, og skriv, hvad du planlægger, som "Roligt løb, 45 minutter". Det er nok. Sport, tid og resten ligger under **{{label weekPlan.more}}**, til når du vil have dem.

{{walk fitness-plan}}

Skærmen **{{label plan.title}}** er den samme uge i fuld størrelse. De to veje ind til den, de tre tal øverst og hvad hver række betyder, står under [Planskærmen](../the-plan-screen/).

## En almindelig uge

De fleste uger er den forrige med ændringer. **{{label weekPlan.copy}}** henter linjerne fra en tidligere uge, eller det, du faktisk gjorde i den. Hold på en post for at flytte den til i morgen, næste uge eller en hvilken som helst dag. Under **{{label weekPlan.more}}** gør **{{label weekPlan.repeats}}** en løbetur eller en svømmetur til en serie, der gentages hver uge eller hver anden uge.

Tid væk har sin egen slags post, med en første dag og en sidste dag, eller ingen sidste dag, mens den stadig står på. En uge kan også rumme en note og mål for tid, distance eller belastning. Et mål er et tal, du skrev. Veloq regner intet ud for det og udfylder intet.

## Tilbage i tiden, og fremad

Enhver uge kan åbnes, tidligere eller kommende, uden grænse i år. Gå med **{{label weekPlan.previousWeek}}** og **{{label weekPlan.nextWeek}}**, eller åbn **{{label plan.weeks.switchWeeks}}** for at se ugerne som en liste. En uge fra sidste måned eller for flere år siden koster ikke mere at åbne end denne.

I Uger sætter **{{label plan.weeks.select}}** kryds ved uger til **{{label plan.weeks.copy}}**, **{{label plan.weeks.move}}** eller at gemme som en plan.

## Et løb og ugerne frem til det

**{{label weekPlan.addRace}}** lægger et løb på en dag, med et bogstav for, hvor meget det betyder. Tryk på det for dets eget ark, som tæller dagene ned. **{{label plan.race.weeksBefore}}** åbner Uger med løbet nederst, så opbygningen står over det.

## Gemte træninger og planer

**{{label planLibrary.title}}**, i menuen øverst på Planskærmen, rummer træninger, du bruger igen, fx et svømmesæt eller en bendag, og planer. En plan er en række uger uden datoer. **{{label planLibrary.beginPlan}}** starter en på en mandag eller slutter den på et løb, der allerede er i din plan, så en otte ugers opbygning slutter i løbsugen. At bruge en plan tilføjer kun. Den ændrer aldrig en uge, du allerede har skrevet.

**{{label planLibrary.addFromFile}}** læser en FIT-, ZWO-, MRC- eller ERG-træningsfil og viser den, før noget skrives.

## At sende planen ud

**{{label plan.share.title}}**, i menuen øverst, skriver de dage, du vælger, som en kalenderfil eller et regneark. Poster uden dag kommer kun med i regnearket.

## At tildele det, du gjorde

Veloq vælger aldrig aktiviteten til en post. En post besvares kun af en aktivitet, når du siger det, eller når du startede optagelsen fra den post. Intet bliver matchet ud fra dag eller sport alene.

Du kan sige det fire steder:

- Fra en post: åbn dens dag og vælg **{{label weekPlan.chooseActivity}}**.
- Fra en aktivitet: dens menu har **{{label weekPlan.planRow}}**, hvor du lægger den på en post, skifter dens post eller starter en ny post ud fra den.
- Efter en optagelse: gennemgangen har en række **{{label recording.plan.row}}**.
- Mange på én gang: **{{label weekPlan.assignTitle}}**, i menuen øverst på Planskærmen, viser de tidligere pas og løb, som intet besvarer. Hvor én aktivitet af samme sport blev lavet den dag, nævner rækken den, men hver boks starter tom. Sæt kryds ved det, der passer, og tryk på **{{label weekPlan.assignButton}}**. Hele partiet er én ændring med én Fortryd.

En tidligere post, som intet besvarer, viser en tankestreg under gjort. Den bliver aldrig kaldt misset.

## Morgenpåmindelsen

På siden **{{label planReminder.pageTitle}}** i Indstillinger er **{{label planReminder.switch}}** slået fra, til du slår den til. Når den er slået til, nævner den de pas og løb, der er planlagt for dagen. En dag uden noget planlagt får ingen påmindelse.

Telefonen rummer påmindelserne for de næste 14 dage. Åbner du ikke Veloq i 14 dage, stopper de, til du åbner den igen. Siden siger det under kontakten. Påmindelserne er én kanal, **{{label planReminder.channelName}}**, så dens lyd og indstilling for låseskærmen er dine at ændre i telefonens egne indstillinger.

{{walk settings-plan-exchange}}

## På startskærmen

Plan-widgetten viser i dag, og på en mellemstor widget de næste to dage. Tryk på en række, så åbner Plan på den dag. Opsætningen står under [widgets og genveje](../../recording/widgets-and-shortcuts/).

## Med intervals.icu

Med en intervals.icu-konto tegnes træninger fra din kalender i den samme uge som dine egne. Du kan flytte eller ændre en kun i Veloq. At holde dine egne poster i trit med intervals.icu er en kontakt på siden **{{label planReminder.pageTitle}}**, **{{label planExchange.switch}}**, slået fra, til du slår den til. Begge dele står under [Planskærmen](../the-plan-screen/) og [udveksling af planer](../../sources/exchanging-plans/).

Uden en konto er planen præcis den samme, bortset fra at der ingen modtagne træninger er at tegne.
