---
title: Health Connect
description: Hent træninger og wellness fra apps på en Android-telefon via Health Connect.
sidebar:
  order: 5
translatedFrom: 0824fc0c0f65880eb2a9f2b6297346ee99cad2bd
claims:
  - says: Health Connect brings activities and wellness from apps on the phone.
    proof: src/features/settings/components/AddSourceSheet.tsx#DETAIL_KEY
  - says: Health Connect shares the last 30 days with Veloq unless past data is allowed, and the source's page says so.
    proof: src/i18n/locales/en-GB.json#historyLimit
  - says: The history grant is changed in the phone's settings, and Veloq reads it again when you return to the app.
    proof: src/features/settings/components/SourcesList.tsx#healthConnectHistoryHeld
  - says: Veloq declares read permissions for Health Connect and no write.
    proof: src/features/health/index.ts
  - says: Deleting a workout in the health app removes it from Veloq unless you have added to it.
    proof: src/i18n/locales/en-GB.json#healthDeleteRemoves
  - says: Health Connect is ranked among the wellness sources after intervals.icu and Garmin, and before Apple Health.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness_resolve.rs#PRECEDENCE
---

På Android er Health Connect stedet, hvor appsene på din telefon lægger deres træninger og daglige tal. Veloq læser fra det som én kilde, så en aktivitet optaget af en ur-app eller en cykelapp kan nå frem til biblioteket uden en konto.

## Sådan tilføjer du det

Tilføj Health Connect fra listen **{{label sources.title}}** på din kontoside med **{{label feed.emptyLibrary.addSource}}**. Veloq spørger først, om forseglede kopier af dets data må komme til dit backuplager, derefter spørger Android, hvilke slags data der skal deles. Hvis der ikke gives adgang, siger kildesiden det og peger dig til telefonens indstillinger. Veloq læser kun og erklærer ingen skriveadgang.

{{gallery sources-screen held}}

## Tredive dage, medmindre du tillader mere

Som standard deler Health Connect de seneste 30 dage. Kildens side siger det, så længe det er grænsen. Tillad ældre data i telefonens indstillinger, og gå tilbage til Veloq, som læser tilladelsen igen, så kommer den ældre historik ind.

## Hver læsning er et job

Mens Health Connect er forbundet, har joblisten under Synkronisering og downloads en række, der hedder Læser dine sundhedsdata. Hver læsning er én kørsel i dens historik, med hvor mange aktiviteter den tilføjede, ændrede eller fjernede. Hvis wellness-delen af en læsning fejler, efter træningerne er kommet ind, ender kørslen som delvist udført med sin grund, og kildens side viser den samme grund.

## At slette en træning

Hvis du sletter en træning i sundhedsappen, forsvinder den også fra Veloq, medmindre du selv har føjet noget til den. At fjerne kilden er noget andet: alle træninger bliver.

## Sammen med andre kilder

En dags wellnesstal kan komme fra Health Connect, når intervals.icu og Garmin ikke har nogen, og før Apple Health og filer. Se [hvilket tal vinder](../advanced/which-figure-wins/) og [at fjerne en kilde](../removing-a-source/).
