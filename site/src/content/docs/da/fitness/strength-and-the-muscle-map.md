---
title: Styrke og muskelkortet
description: Hvad fanen Styrke viser, hvordan du læser muskelkortet, balance og progression, og hvordan du retter et sæt, som uret tog fejl af.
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

Under **{{label insights.title}}** forvandler fanen **{{label insights.strength}}** dine sæt til et billede af, hvor arbejdet går hen. Den vises, når dit bibliotek har styrketræning.

{{walk insights-strength}}

Vælg en periode, fra en uge til seks måneder. Sæt kommer fra filen fra en styrkeaktivitet (fra et ur, for eksempel) eller fra en træning, du har optaget i Veloq. Kun arbejdssæt tæller. Pauser, opvarmning og nedkøling gør ikke.

## Muskelkortet

En krop, forfra og bagfra, farvet efter, hvor meget arbejde hver af 15 muskelgrupper har lavet. Jo mørkere farve, jo mere. Farverne er relative til din mest belastede muskel i perioden, så kortet viser, hvor arbejdet gik hen, ikke om det var nok.

Tryk på en muskel, eller hold og træk hen over kortet, for at læse den og se, hvilke øvelser der rammer den.

De muskler, en øvelse arbejder på, er Veloqs egen tabel efter øvelsestype. En back squat tæller for eksempel som en lårøvelse. Det er en vejledning, ikke en scanning. Den krop, der tegnes, følger det køn, der står i din profil.

## Vægtede sæt

Et sæt tæller fuldt for den primære muskel, det arbejder på, og halvt for hver hjælpemuskel. Bænkpres er et brystsæt og et halvt sæt hver til triceps og skuldre. Gentagelser og volumen halveres på samme måde, så ét løft aldrig tæller dobbelt.

## Balance

**{{label insights.strengthBalance.volumeSplit}}** stiller den ene side af et par op mod den anden: quadriceps mod hamstrings, bryst mod øvre ryg, biceps mod triceps. Den fortæller, hvor skævt volumen er fordelt: tæt på lige, værd at holde øje med, langt fra eller **{{label insights.strengthBalance.oneSided}}**. Den kalder aldrig den ene side bedre. Hvis et par næsten ingen sæt har mellem de to sider, bliver det udeladt frem for at blive bedømt på støj.

## Progression

Uanset hvilken periode du har valgt, ser progression på de seneste fire uger. Den stiller gennemsnittet af de to seneste uger op mod de to før. En ændring på 15 procent eller mere vises som op eller ned.

## Én øvelse

Tryk på en øvelse for at se dit bedste sæt, din estimerede 1RM, dit bedste volumen, 1RM over tid og hver eneste træning. 1RM er et skøn ud fra sæt på et til ti gentagelser, så et sæt på tyve fylder ikke i det.

## Når uret tog fejl

Åbn aktiviteten og derefter **{{label activityDetail.tabs.exercises}}**. Vælg de sæt, der fik det forkerte navn, tryk på **{{label strength.changeExercise}}** og vælg den rigtige. **{{label strength.revertCorrection}}** sætter det tilbage.

På et løft, du optog i Veloq med et ur kørende ved siden af, viser et sæt, hvis gentagelser eller vægt afviger fra urets fil, urets tal under sig. Tryk på dem for at tage dem. Indtil du gør det, beholder sættet det, du loggede.

## Udstyr

Hvis du optager styrketræning i Veloq, tager **{{label strength.equipment.title}}** (under Optagelse og derefter Styrkeindstillinger) imod dine stænger, skiver og faste vægte. Under optagelsen fortæller Veloq dig så, hvad du skal sætte på hver side af stangen.

## Detaljerne

[Styrketal](../advanced/strength-figures/) har regnestykkerne, og kortene i Indsigt står i [Fanen Indsigt](../insights/).
