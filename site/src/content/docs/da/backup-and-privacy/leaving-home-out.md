---
title: Hold hjemmet ude
description: Sådan holder du starten og slutningen af dine aktiviteter, der hvor du bor, ude af et delt spor.
sidebar:
  order: 6
translatedFrom: 87ebba184ddbac39fc38a5dde9823dffbc2790e3
claims:
  - says: With a home set and a radius, GPX and FIT files leave out every part of each track inside a displaced circle that holds the radius around home, and only the exported copy is shortened.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/export.rs#PrivacyTrim
  - says: A library export of GPX or FIT files is trimmed the same way as a single share.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/tests/library_export.rs#a_fit_export_is_trimmed_by_the_privacy_radius_as_a_single_share_is
  - says: The decrypted and encrypted library exports are complete copies that keep the home location.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/tests/library_export.rs#a_decrypted_export_keeps_every_record_and_the_original_whole_under_a_privacy_radius
  - says: No backup carries the home coordinates; a backup carries a marker that a home was chosen, and the restore asks for it again.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/record_backup.rs#home_as_marker
  - says: A home that was chosen and is not held trims around where each track starts and stops.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/export.rs#PrivacyTrim
  - says: With no radius chosen yet, each activity file leaves out its start and end.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/export/privacy.rs#UNANSWERED_RADIUS_M
---

En aktivitet, der starter ved din dør, viser din dør. Deler du sporet eller lægger filen op, er det dér, du bor.

## Sådan sætter du det op

Under **{{label backup.sectionExport}}** åbner du **{{label settings.exportPrivacyRowTitle}}**.

{{walk backup-export}}

Veloq ser på, hvor de fleste af dine aktiviteter starter. Hvis ét sted stikker ud, foreslår den det, og **{{label settings.exportPrivacyConfirm}}** tager det som hjem. Eller tryk på kortet for at sætte hjem, hvor det hører til. Vælg derefter en radius. Veloq siger, hvor mange af dine aktiviteter det forkorter, før du stoler på det.

{{walk backup-export-home}}

Med **{{label settings.exportPrivacyTitle}}** slået til udelader GPX- og FIT-filer hver del af et spor inde i en cirkel omkring hjem, uanset hvor i aktiviteten den ligger. Cirklen er ikke centreret på din dør: den er forskudt fra den med mellem en tredjedel og en halv radius og gjort lige så meget bredere, så den radius, du valgte, altid ligger inden i den, og filer, der deles over tid, ikke afslører, hvor hjem er. Forskydningen er fastlagt af en hemmelighed, der ligger på enheden, og den ændres, når du flytter hjem. Kortet viser denne cirkel, og antallet af forkortede aktiviteter er regnet ud fra den, også for aktiviteter, der passerer hjem undervejs. Kun den eksporterede kopi forkortes. Intet i dit bibliotek ændres, og dine strækninger og tider måles på de fulde spor.

## Udelad start og slutning uden et hjem

Første gang du deler en aktivitet, spørger Veloq, om start og slutning skal udelades. Vælger du det, udelader hver fil de første og sidste 250 m af sporet, og der sættes intet hjem. **{{label settings.exportPrivacyRowTitle}}** viser så, at start og slutning er udeladt, og **{{label settings.exportPrivacyTitle}}** er slået til. Slå den fra for at dele hele filer, uden at du behøver et hjem. Sætter du et hjem senere, trimmes der i stedet omkring det. Har du ikke valgt endnu, udelader hver aktivitetsfil sin start og slutning, til du gør det, og arket siger det. <!-- figure: the 250 m radius, UNANSWERED_RADIUS_M in persistence/export.rs -->

## Hvad det dækker

- GPX- og FIT-filer, uanset om du deler én aktivitet eller eksporterer mange.
- De samme filer lavet fra siden Connect, som på sin Eksport-side siger, om en trimning er sat.

## Hvad det ikke dækker

- Den krypterede og den dekrypterede eksport er hele kopier. De beholder din hjemmeplacering og dine fulde spor, fordi de er til at flytte eller gemme dit bibliotek, ikke til at dele.
- En backup. Den rummer slet aldrig dine hjemmekoordinater. Den rummer kun en note om, at du har valgt et, og efter en gendannelse beder Veloq dig sætte det igen.

## Når en aktivitet er for kort til at dele

Hvis trimningen efterlader for lidt af et spor, siger Veloq, at der ikke er noget tilbage at eksportere, i stedet for at skrive en fil.
