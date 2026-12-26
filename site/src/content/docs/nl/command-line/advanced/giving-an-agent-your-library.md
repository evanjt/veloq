---
title: Je bibliotheek aan een agent geven
description: 'Wat veloq agent aan een AI-agent aanbiedt, de acht leesacties en waar terechtkomt wat een agent leest.'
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

`veloq agent` biedt je bibliotheek aan een AI-agent aan als Model Context Protocol-server. De agent start hem als subproces en praat ermee via standaard in- en uitvoer. De server vraagt je telefoon om elk antwoord en leest alleen.

Koppel de agent eerst met `veloq agent --pair`. Je ziet een QR-code, zoals bij `veloq pair`, en de telefoon wordt om alleen lezen gevraagd. De koppeling van de agent staat los van die van het commando, dus de telefoon toont ze apart. De server gebruikt die koppeling, en de telefoon moet open zijn om te kunnen antwoorden.

## Wat hij aanbiedt

| Tool | Wat hij teruggeeft |
|---|---|
| `library` | Wat de bibliotheek bevat |
| `activities` | Een lijst, hoogstens {{fact agent.activities}} activiteiten |
| `activity` | Eén activiteit |
| `activity_detail` | Het detail van één activiteit |
| `this_week` | De cijfers van deze week |
| `daily_load` | De belasting per dag, voor 1 tot 365 dagen |
| `wellness` | Welzijnswaarden |
| `best_efforts` | De beste inspanningen |

De server spreekt protocolversie 2024-11-05. Hij heeft geen tool die de bibliotheek wijzigt, dus een agent kan er niets mee bewerken, importeren of verwijderen.

## Wat hem begrenst

De telefoon is de grens. Hij geeft de agent alleen leesrechten, dus hij weigert elke schrijfactie uit de koppeling van de agent. De server weigert ook te starten op een koppeling die meer dan lezen toestaat.

Een agent die commando's kan uitvoeren, kan `veloq` draaien met een andere koppeling die op dezelfde computer staat. De telefoon ziet die verzoeken als afkomstig van die koppeling, niet van de agent. Geef een agent alleen een shell op een computer waar je elke koppeling die er staat de agent wilt toevertrouwen.

## Waar de antwoorden naartoe gaan

Wat de agent leest, gaat waarheen die agent het stuurt. Draait de agent bij een dienst, dan wordt wat hij uit je bibliotheek leest naar die dienst gestuurd. De telefoon kan niet zien wat er met een antwoord gebeurt nadat het is vertrokken. Koppel een agent met dat in je achterhoofd, en haal de koppeling weg onder **{{label remoteLink.title}}** als je klaar bent.

De telefoon toont de agent als veloq agent on this computer, los van het commando. Onder **{{label remoteLink.title}}** kun je hem apart verwijderen.
