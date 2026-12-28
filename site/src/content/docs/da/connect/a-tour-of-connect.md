---
title: En rundtur i Connect
description: Rammen om siden Connect, siderne i den, hvad den kan, som telefonen ikke kan, og hvad der kun findes på telefonen.
sidebar:
  order: 3
translatedFrom: e7b334b6e7a66e6e94c3c5b063193a0b09a239fe
claims:
  - says: The sidebar groups the pages as Training, Analysis and Strength, with Library and Settings at the foot.
    proof: web/connect/pages.ts
  - says: Every page, filter and selection has its own address, so Back, bookmarks and copied links work.
    proof: web/connect/router.ts
  - says: Saved views are kept on the phone, so every linked browser sees them.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/saved_views.rs
  - says: The page keeps a copy that anyone who can use that browser can read, and draws pages it already holds without the phone, dated as of the last sync.
    proof: web/connect/copy.ts
  - says: Every edit offers undo in a toast.
    proof: web/connect/ui/Toast.tsx
  - says: Maps, Summary card, Notifications and Backup show on the computer and do not change there.
    proof: web/connect/settings.ts
  - says: Each chart can be viewed as a table, saved as a CSV or saved as an image.
    proof: web/connect/charts/ChartToolbar.tsx
---

Connect er Veloq på en bred skærm, der læser biblioteket på din telefon. Denne side er et kort over det. [Forbind en computer](../linking-a-computer/) kommer først, hvis du ikke har gjort det endnu.

{{walk connect-frame}}

## Rammen

Ned langs venstre side er sidebjælken, i grupper. **Træning** rummer Aktiviteter, Kalender, Kort, Ruter og Strækninger. **Analyse** rummer Fitness, Volumen, Kurver, Zoner, Perioder, Udforsk og Indsigt. **Styrke** rummer Styrke, Øvelser og Træningspas. Bibliotek og Indstillinger sidder nederst, og en Live-session vises i topbjælken kun mens telefonen optager en.

Øverst er der søgning, forbindelsesbrikken og en kontomenu med sprog, tema, tekststørrelse, kopikontakten og en kontakt til at slå enkelttast-genveje fra. Tryk på `Ctrl K` (`⌘ K` på en Mac) for kommandopaletten og `?` for tasterne. Hver side har også en kort tast, som står i [tastaturgenveje](../advanced/keyboard-shortcuts/).

Hver side, hvert filter og hvert valg står i adressen, så Tilbage virker, et bogmærke fører dig tilbage til den samme filtrerede tabel, og et kopieret link åbner den samme visning i en anden forbundet browser.

## Hvad en bred skærm tilføjer

- **Aktiviteter** er én tabel med alt, med filtre for sport, distance, tid og mere, kolonner du vælger og ændrer størrelse på, totaler og gruppering efter label. Markér rækker for at sammenligne, give label, skjule fra heatmappet eller eksportere dem.
- **Sammenlign** lægger to eller flere aktiviteter, strækninger eller øvelser over ét sæt akser.
- **Fitness, Volumen, Kurver, Zoner og Perioder** tager et datointerval og tegner det større, end en telefon kan. Perioder sætter to intervaller side om side.
- **Udforsk** plotter ethvert tal mod ethvert andet og tilpasser en linje. [Analysesiderne](../advanced/the-analysis-pages/) fortæller hvordan.
- **Strækninger** og **Ruter** har listerne og redigeringen. En strækningsside har sin historik under fanen {{label connectPage.sections.history}}, og en rutes side slutter med sin egen, en side ad gangen. En strækning, der er væk, viser stadig sin historik, og en aktivitets ændringslink åbner den ved den post. [Detektionslaboratoriet](../advanced/the-detection-lab/) afprøver strækningsindstillinger på et kort, før du beholder dem.
- **Træningspas** bygger et gemt styrketræningspas med et tastatur.

Visninger, du gemmer, ligger på telefonen, så hver forbundet browser ser dem.

## Diagrammer og tabeller som filer

Hvert diagram har en menu til at se det som en tabel, gemme CSV'en eller gemme et billede. En tabel gemmer de kolonner, du kan se.

## Ændringer

Redigeringer, der laves her, laves på telefonen. Hvor en ændring kan fortrydes, tilbyder dens toast fortryd, og `Ctrl Z` tager den seneste tilbage. En ændring kræver telefonen: hvis Veloq ikke er åben og forrest, siger siden det og venter. Læsning virker uden den.

## Baggrundsjobs

Bibliotek viser hvert job, telefonen kører, under sin gruppe. Hver række viser jobbets tilstand, hvad det venter på, og dets seneste kørsel. En computer, du har forbundet med redigeringsretten, får også de knapper, telefonen tilbyder for det job, som Pause og Kør nu. Annullering af en backup eller en strækningskørsel spørger først, som telefonen gør. En computer, der er forbundet skrivebeskyttet, ser listen og ingen knapper.

## Hvad der bliver på telefonen

Nogle indstillinger læses her og ændres på telefonen: kort, oversigtskortet og notifikationer, og backupsiden rapporterer kun. Sensorer, optagelse, din konto, backup og gendannelse og rydning af cachen findes kun på telefonen. Der er ingen måde at slette en enkelt aktivitet på, hverken her eller på telefonen uden for et fejlfindingspanel. Du kan skjule den fra heatmappet, udelade den fra en rute og slette hele biblioteket, og det er de muligheder, der findes.

## Arbejd uden telefonen

Med kopien slået til åbner sider, den allerede har, uden telefonen og siger **Pr.** med tidspunktet. En side, den ikke har, siger, at den har brug for din telefon. [Forbind en computer](../linking-a-computer/) fortæller, hvordan du slår kopien fra.
