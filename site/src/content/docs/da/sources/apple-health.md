---
title: Apple Health
description: Hent træninger og, hvis du vil, wellness fra Apple Health på en iPhone.
sidebar:
  order: 4
translatedFrom: 0930c6de87fdc0b74373a74c50868d05d064184a
claims:
  - says: Apple Health brings activities and wellness from the health store on the phone.
    proof: src/features/settings/components/AddSourceSheet.tsx#DETAIL_KEY
  - says: Veloq reads from Apple Health and writes nothing to it.
    proof: src/features/health/lib/appleHealthAvailable.ts
  - says: Wellness from Apple Health is a switch of its own, which reads resting heart rate, HRV, sleep, body weight and steps into your wellness days.
    proof: src/i18n/locales/en-GB.json#wellnessDescription
  - says: Deleting a workout in the health app removes it from Veloq unless you have added to it.
    proof: src/i18n/locales/en-GB.json#healthDeleteRemoves
  - says: Adding Apple Health asks first whether sealed copies of its data may go to the backup storage you chose.
    proof: src/features/settings/lib/autobackup/healthNotice.ts
  - says: Apple Health is ranked among the wellness sources after intervals.icu, Garmin and Health Connect.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness_resolve.rs#PRECEDENCE
---

På en iPhone er Apple Health en kilde for sig. Den indeholder træninger fra dit ur og fra andre apps, og Veloq læser dem ind i biblioteket med rute, puls, effekt, kadence, fart og distance.

## Sådan tilføjer du den

Tilføj Apple Health fra listen **{{label sources.title}}** på din kontoside med **{{label feed.emptyLibrary.addSource}}**. Veloq spørger, før den spørger telefonen: forseglede kopier af dine Apple Health-data kan komme til det backuplager, du har valgt, og intet dér kan læses uden din backupnøgle. Derefter spørger telefonen, hvilke slags data der skal deles. Du kan tillade mindre, og Veloq læser kun det, du tillader.

{{gallery sources-screen held}}

## Wellness er en ekstra kontakt

Træninger følger med kilden. Wellness, altså hvilepuls, HRV, søvn, kropsvægt og skridt, er en kontakt på kildens side, fordi mange allerede får dem fra Garmin eller intervals.icu. Når den er slået til, er Apple Health én af de kilder, en wellnessdag kan hente et tal fra, rangeret efter intervals.icu, Garmin og Health Connect. [Hvilket tal vinder](../advanced/which-figure-wins/) har rækkefølgen.

## Hver læsning er et job

Mens Apple Health er forbundet, har joblisten under Synkronisering og downloads en række, der hedder Læser dine sundhedsdata. Hver læsning er én kørsel i dens historik, med hvor mange aktiviteter den tilføjede, ændrede eller fjernede. Hvis wellness-delen af en læsning fejler, efter træningerne er kommet ind, ender kørslen som delvist udført med sin grund, og kildens side viser den samme grund.

## At slette en træning

Veloq læser og skriver intet tilbage. Hvis du sletter en træning i sundhedsappen, forsvinder den også fra Veloq, medmindre du selv har føjet noget til den. At fjerne kilden er noget andet: alle træninger bliver.

Se [at fjerne en kilde](../removing-a-source/).
