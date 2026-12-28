---
title: Planskærmen
description: En uge af din plan ved siden af det, du gjorde, hvordan du åbner den, og hvordan du tilføjer til ugen eller kopierer en anden.
sidebar:
  order: 10
translatedFrom: adf272af5d9ee40a8b8ca0bcd7ac21199e5db552
claims:
  - says: The Plan screen shows one week, with the planned time, the time done and a target, a note row and a row for each entry.
    proof: src/features/plan/screens/PlanScreen.tsx
  - says: The Week plan card opens the Plan screen on the week it shows.
    proof: src/features/fitness/components/sections/WeekPlanCard.tsx
  - says: The Fitness header menu opens the Plan screen on this week.
    proof: src/features/fitness/components/FitnessHeaderMenu.tsx
  - says: A past entry with no activity paired shows the absent mark under done.
    proof: src/features/plan/lib/planWeek.ts#entryPassed
  - says: A workout from intervals.icu can be moved, changed or hidden in Veloq only, and intervals.icu keeps its own.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/plan_stand_ins.rs
  - says: A changed workout is counted once in the week, and a hidden one not at all.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/week_plan/plan_read.rs#build_weeks
  - says: A recording started from a changed workout carries no intervals.icu event number.
    proof: src/features/fitness/hooks/useWeekPlanActions.ts
  - says: An illness or injury mark cannot be changed or hidden.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/plan_stand_ins.rs#refusal_of
  - says: With the plan kept in step, a change to a workout from intervals.icu sends only the fields changed, and only while each still stands there as it was received.
    proof: modules/veloqrs/rust/veloqrs/src/net/exchange.rs#send_elsewhere
  - says: A change is compared with the event read by id in the same pass, never with a stored copy.
    proof: modules/veloqrs/rust/veloqrs/src/net/sync/plan_exchange/mod.rs#read_unread
  - says: A workout its source locks keeps the change in Veloq, and no request is made.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/plan_links.rs#event_may_change
  - says: A change made while keeping in step was off, or one restored from a backup, is sent only after Send this change.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/plan_links/switch.rs#answer_event
  - says: Steps replaced in Veloq, and words whose description changed there since, stay in Veloq after the rest is sent.
    proof: modules/veloqrs/rust/veloqrs/src/net/sync/plan_exchange/mod.rs#drop_sent
  - says: A tap on a race opens its own sheet, with the days to go counted from the athlete's own today.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/week_plan/race.rs
  - says: A race's finish time is the clock time of the activities that answered it, legs summed, and blank when any leg holds no clock time.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/week_plan/race.rs
  - says: A race's letter reads as words, such as Race B, on the week, the day sheet and Weeks.
    proof: src/features/fitness/lib/weekPlanView.ts#raceLabel
  - says: The day sheet draws one row a step, planned beside done, for an entry whose recording kept a step log.
    proof: src/features/plan/components/BesideTable.tsx
  - says: Workouts and plans lists saved workouts, endurance and strength together, newest used first, and saved plans.
    proof: src/features/plan/screens/PlanLibraryScreen.tsx
  - says: Saving weeks as a plan keeps sessions and notes on a day, and leaves out races, time off, targets, the week's note, pairs, links and series.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/week_plan/plan_use.rs#save_weeks_as_plan
  - says: A saved plan holds its own copy of every workout in it, so changing or deleting a saved workout never changes the plan.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/plan_templates.rs
  - says: Using a plan only adds, leaves out an entry equal to one already there, and writes nothing when a week would be too full.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/week_plan/plan_use.rs#use_plan
  - says: Deleting a saved plan leaves the entries already added from it.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/plan_templates.rs#delete
  - says: Keeping the plan in step lists what will go before it is turned on, folds past and changed entries unticked, and sends the day, sport, words, time, distance, steps and note.
    proof: src/features/settings/components/PlanExchangeOffer.tsx
  - says: Each own entry's day sheet line says where it stands with intervals.icu, and offers Use theirs, Keep mine, Send again or Send this change by state.
    proof: src/features/plan/screens/PlanDaySheet.tsx
---

Planen for en uge ligger på fanen Fitness som kortet **{{label weekPlan.title}}**. Skærmen **{{label plan.title}}** er den samme uge i fuld størrelse, med det, du planlagde, ved siden af det, du gjorde.

## Sådan kommer du dertil

To veje ind:

- **{{label plan.open}}**, nederst på kortet **{{label weekPlan.title}}**. Den åbner den uge, kortet viser, så gå først kortet til en anden uge, så følger skærmen med.
- **{{label plan.title}}** i menuen øverst på fanen Fitness. Den åbner denne uge.

{{walk fitness-plan}}

## De tre tal

Øverst på skærmen, under ugens datoer:

- **{{label plan.planned}}** er den planlagte tid lagt sammen, med hvor mange aktiviteter der havde en tid at lægge til (en billedtekst under tallet lyder fx "3 af 4 med tid"). En aktivitet uden tid tæller stadig som en aktivitet, den lægger bare intet til.
- **{{label plan.done}}** er tiden for hver aktivitet i ugen, **{{label plan.allActivities}}**, planlagt eller ej.
- **{{label plan.target}}** er ugens mål. Ét tidsmål for alle sportsgrene vises som en tid. Andre sæt mål viser, hvor mange der er, og en uge uden mål viser en tankestreg.

En tankestreg hvor som helst på skærmen betyder, at ingen kilde gav det tal. Veloq udfylder det ikke med et gæt.

## Ugens note

**{{label plan.weekNote}}** viser den første note på ugen fra din plan, eller en tankestreg, når der ingen er.

## Dagene

Hver dag i ugen har en række, og en dag med flere aktiviteter har flere. En aktivitet viser sin sport, sit navn og to kolonner, **{{label plan.columnPlanned}}** og **{{label plan.columnDone}}**. Tryk på en for at åbne dens dag.

På dagarket har en aktivitet, hvis optagelse fulgte sine trin, også en række for hvert trin, planlagt ved siden af gjort, med trinnets egne ord. Et trin, optagelsen aldrig nåede, lyder **{{label activityDetail.planSteps.notReached}}**. Intet bliver givet karakter, afkrydset eller farvet.

En dag uden noget planlagt viser et plus. Tryk på det for at tilføje en aktivitet til den dag. Aktiviteter uden dag står under **{{label weekPlan.anyDay}}**, til sidst.

Når en aktivitets dag er forbi, og ingen aktivitet blev parret med den, viser dens kolonne for gjort en tankestreg, som læses op som **{{label plan.noActivityPaired}}**. En aktivitet, der stadig ligger forude, viser ikke noget der endnu.

Åbn en dag, og hver aktivitet får en lille tabel, **{{label weekPlan.planned}}** til venstre og **{{label weekPlan.done}}** til højre, uden forskel, procent eller farve imellem. Rækkerne er **{{label plan.measureTime}}**, **{{label plan.measureDistance}}** og **{{label metrics.trainingLoad}}**, og så én række pr. øvelse for et styrkepas, med de sæt, du planlagde, ved siden af de sæt, du loggede. Et tal, ingen kilde gav, er en tankestreg, aldrig et gæt. En aktivitet uden noget planlagt dropper kolonnen for planlagt.

**{{label plan.otherActivities}}** tæller det, du lavede, som ingen aktivitet gjorde krav på. Tryk på den for at åbne dem.

En åben session i denne uge har ved siden af **{{label weekPlan.start}}** **{{label weekPlan.placesRow}}**. Den åbner dine egne ruter og strækninger, der starter inden for 25 km <!-- figure: FIT_RADIUS_METRES in persistence/nearby_routes.rs -->, den bedst egnede til sessionen først, højst ti. Hver række er én linje: navn, længde, hvor langt væk og hvorfor den passer, med den planlagte værdi ved siden af stedets. **{{label weekPlan.placesAll}}**, **{{label weekPlan.placesFlat}}** og **{{label weekPlan.placesClimbs}}** indsnævrer listen til strækninger af den slags. At åbne arket spørger aldrig om din placering. Det bruger en position, telefonen allerede har, ellers ser det sig om, hvor du plejer at starte, og siger hvilken. **{{label weekPlan.placesNearMe}}** vises, når ingen position blev brugt, og det er kun dette tryk, der må spørge. **{{label weekPlan.startHere}}** på en rutes række åbner Optag til sessionen med ruten allerede fulgt, og Optags ruteliste åbner derefter med **{{label recording.routeOverlay.fitsPlan}}**. En strækningsrække har ikke den knap, for en strækning følges ikke på telefonen.

Besluttede du tirsdag, hvor lørdagens bakkeintervaller skal køres? **{{label weekPlan.placeChoose}}** på en række beholder den rute eller strækning på sessionen, og dagsarket viser så dens navn, hvor **{{label weekPlan.placesRow}}** stod. **{{label weekPlan.start}}** på en session med en valgt rute åbner Optag med ruten allerede fulgt. Den valgte række lyder **{{label weekPlan.placeClear}}**, som tager valget af. Begge ændringer har en Fortryd. Valget er en del af din plan, så det går med i hver backup og kommer tilbage med en gendannelse. En strækning, der senere udgår, eller en rute, der grupperes om, holder simpelthen op med at blive vist og dukker op igen, hvis registreringen bringer den tilbage.

## Løb

Et løb bærer sit bogstav i ord: **{{label weekPlan.raceNoLetter}}**, så A, B eller C, på ugen, på dets dag og i Uger. Et løb uden bogstav siger bare **{{label weekPlan.raceNoLetter}}**.

Tryk på et løb for at åbne dets eget ark i stedet for dets dag. Det tæller ned til startstregen fra din egen i dag: et antal dage forude, **{{label plan.race.today}}** på dagen og **{{label plan.race.past}}**, når det er overstået. Under det står **{{label plan.race.date}}**, **{{label plan.race.startTime}}**, **{{label plan.race.distance}}**, **{{label plan.race.priority}}**, **{{label plan.race.goal}}** og **{{label plan.race.finish}}**, hver med en tankestreg som pladsholder, til der er noget at vise, og din note, hvis du skrev en.

**{{label plan.race.finish}}** er urtiden for de aktiviteter, der er parret med løbet, stop med. Et løb i dele, fx svømning, cykeldel og løb, lægger sine dele sammen og viser hver af dem under **{{label plan.race.legs}}**. Hvis en del ikke har nogen urtid, står sluttiden tom i stedet for at blive gættet.

Fra arket:

- **{{label weekPlan.start}}** begynder at optage det, på et løb i denne uge uden noget parret endnu.
- **{{label weekPlan.chooseActivity}}** parrer en aktivitet, du allerede har lavet, med det.
- **{{label weekPlan.edit}}** åbner et løb, du selv har lavet, i editoren. Et løb fra en kilde ændres kun dér.
- **{{label plan.race.weeksBefore}}** åbner Uger med løbets uge nederst, så opbygningen står over det.

Det næste løb står også øverst på listen Uger. Tryk på det for at åbne det samme ark.

## At flytte og kopiere en aktivitet

Hold på en aktivitet, du selv har lavet, for at åbne dens menu: **{{label weekPlan.tomorrow}}**, **{{label weekPlan.nextWeek}}**, **{{label weekPlan.pickDay}}**, **{{label weekPlan.copyTitle}}** og **{{label weekPlan.remove}}**. En skærmlæser læser de samme valg op som handlinger på rækken. En aktivitet, der kom fra en kilde, har ingen menu. En træning fra intervals.icu kan stadig ændres kun i Veloq fra sin dag, som næste afsnit siger.

**{{label weekPlan.pickDay}}** og **{{label weekPlan.copyTitle}}** åbner et ark med en uge at gå igennem og ugens dage. Arket siger, hvad der lander på dagen, og hvor mange kopier der er nye, og hvor mange der allerede svarer til en aktivitet dér, før du bekræfter. En flytning eller kopi, der ville overfylde en uge, afvises helt.

## Træninger fra intervals.icu

En træning, din træner eller en træningsplan lagde på intervals.icu, tilhører intervals.icu, så Veloq ændrer den ikke dér. Åbn dens dag, og du kan stadig bøje den til den uge, du faktisk har, kun i Veloq:

- **{{label weekPlan.standInMove}}** lægger den på en anden dag. Torsdagens intervaller kan blive til lørdagens.
- **{{label weekPlan.standInChange}}** ændrer dens navn, tid, starttidspunkt eller beskrivelse.
- **{{label weekPlan.standInHide}}** tager den af ugen.

Under træningen står en linje om, hvad der skete, fx "Ændret i Veloq. intervals.icu har stadig tirsdag." **{{label weekPlan.standInOriginal}}** fjerner din ændring og viser træningen, som intervals.icu har den. Hver af disse har sin egen Fortryd, og en skjult træning kommer tilbage med den.

En ændret træning tælles én gang i ugens tal, på den dag, du lagde den. En skjult er ikke med i nogen af dem. Din ændring gemmes i Veloq og i dens backup. Så længe din plan ikke holdes i trit med intervals.icu, sendes den aldrig dertil. Den beskrivelse, du ser, er trænerens egen med din redigering lagt oven på, aldrig en beskåret kopi.

### Når din plan holdes i trit

Med **{{label planExchange.switch}}** slået til, på siden Træningsplan, hedder knapperne **{{label weekPlan.exchangeMove}}** og **{{label weekPlan.exchangeChange}}**, og ændringen går til intervals.icu og vises også med det samme her. Skjuling bliver i Veloq.

Med kontakten slået til tilbyder dagen for en modtaget træning også **{{label planExchange.deleteAction}}**. Den spørger først, under **{{label planExchange.deleteTitle}}**, fordi intervals.icu ikke kan sætte en slettet træning tilbage, og en anden kan se på den dér. **{{label planExchange.deleteConfirm}}** skjuler træningen her med det samme og viser en Fortryd i nogle sekunder. Fortryd inden for tiden, og intet sendes. Når tiden er gået, sletter Veloq træningen på intervals.icu, og den forbliver skjult her for altid. **{{label common.cancel}}** skriver intet.

Hvis intervals.icu afviser det, bliver træningen i din kalender, tegnes igen her, og notifikationspanelet siger det. En træning, der allerede var væk dér, er simpelthen væk.

En sletning, der stadig mangler, gemmes ikke i en backup.

Veloq læser begivenheden igen lige før afsendelse og sender kun de felter, du har ændret. En flytning sender den nye start og slutning sammen, med det samme antal dage. En omdøbning sender navnet. Tags, farve, vedhæftninger og resten af trænerens beskrivelse bliver, som de er. Når intervals.icu svarer med din ændring, vises træningen, som intervals.icu har den.

Hvis nogen har ændret det samme felt på intervals.icu, siden du ændrede dit, sendes intet. Linjen under træningen siger, at den er ændret begge steder, og du vælger **{{label planExchange.useTheirs}}** eller **{{label planExchange.keepMine}}**. En træning, en anden har lavet, spørger, før dens navn eller beskrivelse ændres dér, da de også ser den.

Nogle ting bliver i Veloq, og linjen siger det:

- En træning, dens kilde låser. Knapperne beholder deres navne med kun Veloq.
- En redigering af beskrivelsen, når beskrivelsen er ændret på intervals.icu siden. Dine andre ændringer går stadig.
- Trin, du har erstattet, da trinnene på intervals.icu ligger inde i beskrivelsen.
- En ændring, intervals.icu afviser. Den prøves ikke igen, før du beder om det.

En ændring, du lavede, mens holde i trit var slået fra, eller en, der kom tilbage med en gendannelse, sendes ikke af sig selv. Dens dag tilbyder **{{label planExchange.sendChange}}**.

Hvis intervals.icu ændrer træningen bagefter, siger linjen under den det. En optagelse, der er startet fra en ændret træning, er ikke knyttet til begivenheden på intervals.icu, da det, du gjorde, ikke længere er det, den planlagde.

Markeringer for sygdom og skade vises, som de er modtaget, og kan ikke ændres eller skjules.

## Når din aktivitet og en modtaget er det samme pas

Du planlagde selv en træning, og din træner lagde den samme træning på intervals.icu. Åbn dagen for din egen aktivitet, og **{{label weekPlan.sameAsPick}}** viser ugens modtagne pas. Vælg et, så tegnes de to som ét: din aktivitet, med linjen "Samme som passets navn på intervals.icu" under, og den tager den aktivitet, der svarede på en af dem. Intet sendes til intervals.icu, og ingen tekst flyttes.

**{{label weekPlan.notTheSame}}** tager ordet tilbage, og begge aktiviteter tegnes igen. Hver har sin egen Fortryd. Ordet gemmes i Veloq og i dens backup. Markeringer for sygdom og skade tilbydes aldrig.

## At gentage et pas

Under **{{label weekPlan.more}}** i aktivitetsarket gør **{{label weekPlan.repeats}}** et pas til en serie. Vælg **{{label weekPlan.repeatEveryWeek}}** eller **{{label weekPlan.repeatEverySecond}}**, sæt kryds ved ekstra ugedage, og gå antallet af uger op eller ned. Arket nævner, hvor mange aktiviteter det tilføjer, og datoen for den sidste, og en gentagelse, der ville overfylde en uge, afvises helt.

Hver aktivitet i en serie er sin egen, med sin egen træning, så en ændring af én ændrer aldrig resten, medmindre du beder om det. På en aktivitet i en serie er **{{label weekPlan.scopeOne}}** standard for en redigering, en flytning og en fjernelse. **{{label weekPlan.scopeLater}}** rammer aktiviteten og hver senere og siger først, hvor mange der ændres. Tidligere aktiviteter bliver, som de var.

## At kopiere en uge

**{{label weekPlan.copy}}** tager linjerne fra en tidligere uge, det, du faktisk gjorde i den, eller de pas og daterede noter, intervals.icu planlagde for den, og lægger dem til ugen på skærmen. Gå ugen øverst i arket for at lægge dem til en anden uge i stedet, hvilket kopierer hele kildeugens pas og daterede noter. Et planlagt pas kopieres, som du ser det her, også hvis det er ændret eller skjult i Veloq, med sport, navn, tid, distance og dag. Dets trin kopieres ikke. Uden en intervals.icu-konto tilbydes valget ikke.

## At flytte en uge

**{{label weekPlan.moveWeekTitle}}**, i menuen øverst, flytter alt, du skrev i ugen på skærmen, til den uge, du går til, men ikke de aktiviteter, en aktivitet allerede har svaret på.

## At holde planen i trit med intervals.icu

Med en intervals.icu-konto har siden **{{label planReminder.pageTitle}}** i Indstillinger en gruppe **{{label planExchange.group}}** med én kontakt, **{{label planExchange.switch}}**. Den er slået fra, til du slår den til, og dine egne aktiviteter bliver i Veloq, mens den er slået fra.

{{walk settings-plan-exchange}}

Når du slår den til, åbner der en liste, før noget sendes, med overskriften **{{label planExchange.listTitle}}**. Den tæller de aktiviteter, der skal afsted, og **{{label planExchange.all}}** sætter kryds ved eller rydder de kommende. Hver aktivitet har sin egen boks. To slags ligger foldet sammen under en række hver, og **{{label planExchange.show}}** åbner dem, og **{{label planExchange.fold}}** lukker dem igen:

- Tidligere aktiviteter, som starter uden kryds.
- Aktiviteter, der blev ændret, mens kontakten var slået fra, som starter uden kryds.

Hvis du har parrede aktiviteter fra før i dag, siger en række mere, hvor mange, og dens boks afgør, om de parringer også sendes. **{{label planExchange.continue}}** slår kontakten til med det, der er sat kryds ved, og **{{label planExchange.notNow}}** lader den være slået fra.

Det, der sendes, er dag, sport, ord, tid, distance, trin og note for hver aktivitet. Enhver, der kan se den kalender på intervals.icu, ser dem. Mål, tid væk og aktiviteter uden dag sendes aldrig. Et pas, der allerede er på intervals.icu, sendes ikke to gange.

Det kræver to tilladelser på intervals.icu, bedt om sammen på én side: kalenderskrivning og aktivitetsskrivning. Uden kalenderskrivning forbliver kontakten slået fra, og siden siger det, og intet sendes. Uden aktivitetsskrivning går dine aktiviteter stadig, men parringer bliver i Veloq, og **{{label planExchange.allow}}** beder om tilladelsen igen. En personlig API-nøgle har allerede begge.

Under kontakten siger én linje, hvor den står: hvornår den sidst sendte, hvor mange aktiviteter der venter, eller hvor mange der allerede er på intervals.icu, mens den er slået fra. Når du slår kontakten fra, stopper afsendelsen, og alt, der allerede er på intervals.icu, bliver, som det er.

### Hver aktivitet på dagarket

Åbn en dag, og hver af dine egne aktiviteter har en linje, der siger, hvor den står:

- **{{label planExchange.line.onIntervals}}**: sendt og ens på begge sider.
- **{{label planExchange.line.waiting}}**: ikke sendt endnu.
- **{{label planExchange.line.changedHere}}**: ændret i Veloq, siden den blev sendt. **{{label planExchange.sendChange}}** sender den.
- **{{label planExchange.line.changedOnBothBare}}**: ændret på begge sider, med den anden sides version vist. **{{label planExchange.useTheirs}}** tager intervals.icu's version, og **{{label planExchange.keepMine}}** beholder din og sender den.
- **{{label planExchange.line.removedThere}}**: taget af intervals.icu. Aktiviteten bliver i Veloq, og **{{label planExchange.sendAgain}}** sætter den tilbage dér.
- **{{label planExchange.line.refusedBare}}**: intervals.icu sagde nej, med sin begrundelse, når den gav en. **{{label planExchange.sendChange}}** prøver igen.
- **{{label planExchange.line.stays}}**: ikke sendt, fordi der ikke var sat kryds, med begrundelsen, når der er en: en tidligere aktivitet, en aktivitet uden dag, et mål, tid væk, der stadig står på, eller en, der kun findes i Veloq.

Intet her sendes på gætteri. En aktivitet går kun, efter du slog kontakten til og satte kryds ved den, eller lavede den bagefter.

## At arrangere ugen

**{{label plan.arrange.menu}}**, i menuen øverst, gør hver af dine egne aktiviteter til en række, du kan flytte rundt på. Træk i dens håndtag til en anden dag, og hold den nær skærmens top eller bund for at rulle dér, eller tryk på pilene op og ned for at flytte den en dag ad gangen. Ved store tekststørrelser forsvinder håndtaget, og pilene bliver. Aktiviteter fra en kildes kalender flyttes ikke her.

**{{label plan.arrange.title}}** træder i stedet for bjælken. Intet skrives, før **{{label common.done}}**, som sender hele ugen som én ændring med én Fortryd. **{{label common.cancel}}** og Tilbage forlader tilstanden og spørger først, når du har flyttet noget. Hvis en aktivitet blev ændret eller forsvandt, mens du arrangerede, flyttes intet, og beskeden nævner den.

## At tildele tidligere uger

**{{label weekPlan.assignTitle}}** i menuen øverst på skærmen åbner hvert tidligere pas og løb, som ingen aktivitet svarer på, fire uger ad gangen. **{{label weekPlan.assignLoadMore}}** går længere tilbage.

Hvor præcis én aktivitet af samme sport blev lavet den dag, og ingen anden åben aktivitet af den sport ligger på den, nævner rækken den. Hver boks starter tom, og intet tildeles, før du sætter kryds og trykker på **{{label weekPlan.assignButton}}**. **{{label weekPlan.assignSelectAll}}** sætter kryds ved forslagene og lader resten være. En række med flere aktiviteter at vælge imellem siger **{{label weekPlan.assignChoose}}** og åbner listen. En aktivitet uden noget i nærheden udelades.

Hele partiet er én ændring med én Fortryd. Hvis en aktivitet blev besvaret, mens siden stod åben, tildeles intet, og siden siger hvilken.

## Bjælken

Nederst på skærmen, hvor den bliver, mens ugen skifter:

- **{{label weekPlan.previousWeek}}** og **{{label weekPlan.nextWeek}}** går en uge ad gangen.
- **{{label weekPlan.thisWeek}}** hopper tilbage til den aktuelle uge. Den er dæmpet, når du allerede er der.
- **{{label weekPlan.add}}** starter en ny aktivitet.

Efter en ændring tilbyder menuen øverst en Fortryd for den, som sætter den tilbage.

## Gemte træninger og planer

**{{label planLibrary.title}}**, i menuen øverst, gemmer det, du vil bruge igen. Den har to lister.

**{{label planLibrary.workouts}}** rummer hver gemt træning, udholdenhed og styrke sammen, den du brugte sidst øverst. Tryk på en for at åbne dens builder. Hold på den for at omdøbe, duplikere eller slette den. At ændre en gemt træning omskriver aldrig en uge: hver aktivitet har sin egen kopi. Når kommende aktiviteter stadig har den gamle, tilbyder Veloq at opdatere dem og lader tidligere og besvarede aktiviteter være.

**{{label planLibrary.addFromFile}}**, under træningerne, læser én FIT-, ZWO-, MRC- eller ERG-træningsfil og viser den, før noget skrives: trinbjælken, antallet af trin, sporten og alt, filen sagde, som en træning af trin ikke kan rumme, som beskeder på skærmen. En fil, der ikke nævner nogen sport, beder dig vælge løb, cykling eller svømning. Mål i en ZWO- eller MRC-fil forbliver en procentdel af din FTP, og i en ERG-fil eller en FIT-fil i watt forbliver de watt. **{{label planLibrary.addToDay}}** lægger den på den dag, du vælger, og **{{label weekPlan.saveForReuse}}** gemmer den blandt dine gemte træninger uden dag. Hver er én ændring med sin egen Fortryd. En optaget aktivitet sendes til **{{label planLibrary.fileOpenImport}}**, og en styrkefil til styrkeimporten. En fil over 512 KB eller med flere trin, end en træning rummer, afvises med begrundelsen.

**{{label planLibrary.plans}}** rummer dine gemte planer. For at lave en skal du trykke på **{{label plan.weeks.select}}** i Uger, sætte kryds ved ugerne og trykke på **{{label planLibrary.saveAsPlan}}**. En plan tager det, en kopiering af en uge tager: pas og noter på en dag. Løb, tid væk, mål, ugens note, parrede aktiviteter, links og gentagelser udelades. Hver træning kommer med helt, så en plan forbliver, som du gemte den, uanset hvad der senere sker med træningen.

En gemt plan åbner som sine uger, "Uge 2 af 8", uden datoer. Redigér en aktivitet med det samme ark som enhver anden aktivitet. Det ændrer kun planen, aldrig din kalender.

**{{label planLibrary.beginPlan}}** spørger om én ting: start på en mandag, eller slut på et løb, der allerede er i din plan, så en otte ugers opbygning til et halvmaraton slutter i løbsugen. Den viser hver uge, den fylder, hvad den tilføjer, og hvad der allerede er der. Den tilføjer kun. En aktivitet, der er lig med en, der allerede er på ugen, udelades, og hvis en uge ville blive for fuld, skrives intet, og ugen nævnes. Hele planen tages af igen med én Fortryd.

At slette en gemt plan lader de aktiviteter, der allerede er tilføjet fra den, blive. Veloq leveres ikke med egne planer.
