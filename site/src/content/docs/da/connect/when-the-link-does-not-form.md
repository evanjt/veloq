---
title: Når linket ikke dannes
description: Hvad hver besked på siden betyder, og hvad du kan gøre ved den.
sidebar:
  order: 5
translatedFrom: f82f5a47e2284351352743020d27e82c38931bba
claims:
  - says: Writes need Veloq in front on the phone, and a write while it is locked answers that the phone is locked.
    proof: modules/veloqrs/rust/veloqrs/src/remote/service.rs#PHONE_LOCKED
  - says: A wake lets the phone answer reads for a short window while Veloq is not open.
    proof: src/features/settings/lib/deviceLink/remoteLink.ts#WAKE_WINDOW_MS
  - says: There is no relay of data, so if the two devices cannot form a direct path the link does not work.
    proof: modules/veloqrs/rust/veloq-link/src/lib.rs
  - says: A link code lasts two minutes and can be used once.
    proof: modules/veloqrs/rust/veloq-link/src/pairing.rs#PAIRING_TTL_SECS
  - says: A link lapses after thirty days without a connection.
    proof: modules/veloqrs/rust/veloq-link/src/pairing.rs#LINK_TTL_SECS
  - says: A page and a phone that do not speak the same version of the link say which one to update.
    proof: web/connect/link.ts
  - says: Clearing the browser's data makes the page forget its link.
    proof: web/connect/session.ts
---

Det meste, der går galt med Connect, er en af tre ting: telefonen er ikke åben, koden er gammel, eller de to enheder kan ikke finde hinanden. Beskederne nedenfor er ordene på siden og telefonen.

{{walk connect-read-errors}}

## Siden og telefonen

| Du ser | Det betyder | Hvad du skal gøre |
|---|---|---|
| **Åbn Veloq på din telefon og hold den oplåst** | Telefonen svarer ikke. | Åbn Veloq og lad den være forrest. Siden forbinder af sig selv. |
| **Åbn Veloq på din telefon for at ændre dette** | Læsning kan komme fra kopien eller et kort vækkeopkald, men en ændring kræver, at appen er forrest. | Åbn Veloq på telefonen og gør det igen. |
| **Har brug for din telefon** | Den side findes ikke i kopien på denne computer. | Åbn Veloq på telefonen. |
| **Ikke en gyldig linkkode, eller den er udløbet**, på telefonen | Koden er over {{fact link.pairingSeconds}} sekunder gammel eller er brugt. | Tag en ny kode fra siden og scan igen. |
| **Opdatér Veloq på din telefon** | Telefonen er ældre, end siden kan tale med. | Opdatér Veloq og indlæs siden igen. |
| **Indlæs denne side igen** | Telefonen er nyere end siden. | Indlæs igen. Hvis det bliver ved, er den nyere side ikke online endnu. |
| **Denne browser kan ikke forbinde til telefonen** | Browseren kan ikke oprette forbindelsen eller beholde sin nøgle. | Brug en aktuel Chrome, Edge eller Firefox. |
| **Denne browser har glemt sit link** | Dens gemte data blev ryddet. | Scan igen. |

{{walk connect-phone-behind}}

## Forbundet, men siden venter

Et link kræver, at telefonen er åben, til det meste. Læsning fra kopien virker uden, og en push kan vække telefonen i nogle sekunder for at hente det, der er ændret. Skrivninger, importer og eksporter kræver altid, at Veloq er åben og forrest.

På en iPhone viser et vækkeopkald, der ikke bliver leveret, i stedet en notifikation, du kan trykke på.

Når du har afbrudt på telefonen, eller når telefonen har været uden for rækkevidde et stykke tid, tilbyder siden **Giv telefonen besked**. Den beder hjælperen vise en notifikation på telefonen, som du trykker på for at åbne Veloq. Siden siger, hvornår anmodningen blev sendt. Hjælperen tillader én sådan notifikation om dagen for hvert link, så et andet tryk samme dag afvises, og siden siger det.

## De to enheder kan ikke finde hinanden

Veloq bruger ingen server til at bære dine data. Enhederne mødes via en hjælper, der præsenterer dem, og taler så direkte. Hvis der ikke dannes en direkte vej, virker linket ikke, og der er intet relæ at falde tilbage på.

- Sæt først begge på det samme Wi-Fi. Sidens eget råd, når den ikke kan nå telefonen, er det samme.
- Under **{{label remoteLink.title}}**, **{{label remoteLink.advancedTitle}}**, tjek at **{{label remoteLink.directTitle}}** er slået til. Det er den som standard. Telefonen viser dér hver adresse, den svarer på, hver med sin egen **{{label remoteLink.directAddressCopy}}**.
- Over en VPN har telefonen mere end én adresse, og computeren kan kun nå nogle af dem. Når siden siger, at telefonen ikke svarede, tilbyder den en boks til en adresse: skriv en, telefonen viser, og siden ringer den op med det samme. Kommandoen `veloq` tager den samme adresse med `--phone ADDR:PORT`.
- Et arbejds- eller gæstenetværk, der isolerer enheder fra hinanden, blokerer en direkte vej.
- At nå en hjemmecomputer fra en telefon på mobildata er ikke målt, så Veloq lover det ikke.

## Et link, der er væk

Et link udløber efter {{fact link.idleDays}} dage uden forbindelse. Siden har så brug for en ny scanning. Du kan også fjerne en browser på telefonen under **{{label remoteLink.title}}**, og siden vil bede om at blive forbundet igen.

[Forbind en computer](../linking-a-computer/) har trinnene.
