---
title: Hvad Veloq er
description: Hvad Veloq gør med dine aktiviteter, hvad den gemmer, og hvor den gemmer det.
sidebar:
  order: 1
translatedFrom: e2fd32820cba1e6ac70bc6ffe2fe224abffdfe19
claims:
  - says: The library is one database file in the app's own storage, and no Veloq server holds training data.
    proof: src/shared/native/engine.ts
  - says: The only Veloq server pieces are a sign-in relay at auth.veloq.fit and push device tokens.
    proof: src/features/auth/constants.ts#OAUTH
  - says: Sections and routes are found on the phone from tracks already in the library.
    proof: modules/veloqrs/rust/tracematch/src/sections/mod.rs
  - says: The app runs on Android and iOS at or above the stated versions.
    proof: app.json
---

Veloq læser dine aktiviteter og viser dem tilbage mere detaljeret end det sted, de kom fra. Den tegner dem på et kort, tæller tiden i hver zone og opdager de veje og stigninger, du bliver ved med at vende tilbage til. Belastning, fitness, træthed og form kommer fra intervals.icu, så uden en intervals.icu-konto vises de ikke.

Den er bygget om én idé: tallene er dine, og de ligger på din telefon.

## Hvad den gemmer

Alt havner i et **bibliotek**, én databasefil inde i appens eget lager. Aktiviteter, wellness, strækninger, indstillinger og de udregninger, der er lavet på dem, ligger alle i den. Der er ingen Veloq-konto og ingen Veloq-server, der holder din træning. To små dele er hostet: relæet, der afslutter et intervals.icu-login (det holder appens hemmelighed, ikke dine data), og push-tokens, der lader notifikationer finde din telefon.

Strækninger og ruter regnes også ud på telefonen, ud fra spor, du allerede har. Se [ruter og strækninger](../../routes-and-sections/).

## Hvor aktiviteterne kommer fra

Et bibliotek kan fyldes fra mere end ét sted, og ingen af dem er obligatorisk:

- **intervals.icu**, den rigeste kilde. Veloq er ikke tilknyttet den. Den giver den planlagte kalender, din profil og dens egne tal.
- **En Garmin-nøgle**, til Garmins aktiviteter uden en intervals.icu-konto.
- **Filer**, du importerer: FIT, GPX, TCX og hele kontoeksporter.
- **Health Connect** eller **Apple Health**, hvor telefonen tilbyder dem.
- **At optage** en aktivitet i selve Veloq.

Næste side, [måder at komme ind på](../ways-in/), tager dig igennem valgene.

## Hvad den kræver

Veloq kører på Android {{fact os.androidMin}} og nyere og på iOS {{fact os.iosMin}} og nyere.

## Hvad du kan læse næste gang

Hvis du vil kigge, før du springer, så prøv [demoen](../the-demo/). Hvis du ved, hvad du vil, så gå til [måder at komme ind på](../ways-in/).
