---
title: At give en agent dit bibliotek
description: Hvad veloq agent serverer til en AI-agent, de otte læsninger, den tilbyder, og hvor det, en agent læser, havner.
sidebar:
  order: 3
translatedFrom: 5c7a57acb6385ccb9301561f52df9b4e1f7e81f9
claims:
  - says: veloq agent is a Model Context Protocol server on standard input and output, and it only reads.
    proof: modules/veloqrs/rust/veloq-cli/src/agent.rs
  - says: The server speaks the protocol version 2024-11-05.
    proof: modules/veloqrs/rust/veloq-link-client/src/mcp.rs
  - says: The server offers eight tools, library, activities, activity, activity_detail, this_week, daily_load, wellness and best_efforts.
    proof: modules/veloqrs/rust/veloq-link-client/src/tools.rs
  - says: The activities tool returns at most twenty activities.
    proof: modules/veloqrs/rust/veloq-link-client/src/tools.rs#MAX_ACTIVITIES
  - says: The daily_load tool takes 1 to 365 days.
    proof: modules/veloqrs/rust/veloq-link-client/src/tools.rs
  - says: The agent asks the phone to let it read alone, and it refuses to serve a pairing that holds more.
    proof: modules/veloqrs/rust/veloq-cli/src/link.rs#load_agent
  - says: The agent names itself to the phone as veloq agent on this computer.
    proof: modules/veloqrs/rust/veloq-cli/src/link.rs#AGENT_PRODUCT
  - says: The agent keeps its pairing in agent-pairing.json, beside the command's pairing.
    proof: modules/veloqrs/rust/veloq-cli/src/link.rs#agent_path
---

`veloq agent` serverer dit bibliotek til en AI-agent som en Model Context Protocol-server. Agenten starter den som en underproces og taler med den over standard input og output. Serveren spørger din telefon om hvert svar, og den læser kun.

Par først agenten med `veloq agent --pair`. Den viser en QR-kode, som `veloq pair` gør, og beder telefonen om kun at måtte læse. Agentens parring holdes adskilt fra kommandoens, så telefonen lister dem hver for sig. Serveren bruger den parring, og telefonen skal være åben for at svare.

## Hvad den tilbyder

| Værktøj | Hvad det returnerer |
|---|---|
| `library` | Hvad biblioteket rummer |
| `activities` | En liste, højst {{fact agent.activities}} aktiviteter |
| `activity` | Én aktivitet |
| `activity_detail` | Detaljerne for én aktivitet |
| `this_week` | Denne uges tal |
| `daily_load` | Belastningen for hver dag, for 1 til 365 dage |
| `wellness` | Wellnessværdier |
| `best_efforts` | De bedste indsatser |

Serveren taler protokolversion 2024-11-05. Den har intet værktøj, der ændrer biblioteket, så en agent kan ikke redigere, importere eller slette gennem den.

## Hvad der begrænser den

Telefonen er grænsen. Den giver agenten kun læseret, så den afviser enhver skrivning, der kommer fra agentens parring. Serveren nægter også at starte på en parring, der rummer mere end læsning.

En agent, der kan køre kommandoer, kan køre `veloq` med en anden parring, der er gemt på den samme computer. Telefonen ser de forespørgsler som kommende fra den parring og ikke fra agenten. Giv kun en agent en shell på en computer, hvor hver parring, der er gemt dér, er en, du stoler på, at den bruger.

## Hvor svarene havner

Alt, agenten læser, går derhen, hvor agenten sender det. Hvis agenten kører på en tjeneste, sendes det, den læser fra dit bibliotek, til den tjeneste. Telefonen kan ikke se, hvad der sker med et svar, efter det har forladt den. Kobl en agent med det in mente, og fjern koblingen under **{{label remoteLink.title}}**, når du er færdig.

Telefonen lister agenten som veloq agent på denne computer, adskilt fra kommandoen. Under **{{label remoteLink.title}}** kan du fjerne den alene.
