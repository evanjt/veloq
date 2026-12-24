---
title: Einem Agenten deine Bibliothek geben
description: Was veloq agent einem KI-Agenten anbietet, die acht Lesezugriffe und wohin das geht, was ein Agent liest.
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
`veloq agent` stellt deine Bibliothek einem KI-Agenten als Model-Context-Protocol-Server zur Verfügung. Der Agent startet ihn als Unterprozess und spricht über Standardeingabe und Standardausgabe mit ihm. Der Server fragt für jede Antwort dein Telefon und liest nur.

Verknüpfe den Agenten zuerst mit `veloq agent --pair`. Das zeigt einen QR-Code, so wie `veloq pair`, und bittet das Telefon um reinen Lesezugriff. Die Verknüpfung des Agenten wird getrennt von der des Befehls aufbewahrt, deshalb listet das Telefon sie einzeln. Der Server nutzt diese Verknüpfung, und das Telefon muss geöffnet sein, damit es antworten kann.

## Was er anbietet

| Tool | Was es liefert |
|---|---|
| `library` | Was die Bibliothek enthält |
| `activities` | Eine Liste, höchstens {{fact agent.activities}} Aktivitäten |
| `activity` | Eine Aktivität |
| `activity_detail` | Die Details einer Aktivität |
| `this_week` | Die Zahlen dieser Woche |
| `daily_load` | Die Belastung jedes Tages, für 1 bis 365 Tage |
| `wellness` | Wellness-Werte |
| `best_efforts` | Die besten Leistungen |

Der Server spricht die Protokollversion 2024-11-05. Er hat kein Tool, das die Bibliothek verändert, ein Agent kann darüber also nichts bearbeiten, importieren oder löschen.

## Was ihn begrenzt

Die Grenze ist das Telefon. Es gibt dem Agenten nur Lesezugriff und weist deshalb jeden schreibenden Zugriff ab, der von der Verknüpfung des Agenten kommt. Der Server weigert sich außerdem zu starten, wenn die Verknüpfung mehr als Lesezugriff hat.

Ein Agent, der Befehle ausführen kann, kann `veloq` mit einer anderen Verknüpfung ausführen, die auf demselben Computer liegt. Das Telefon sieht diese Anfragen als von jener Verknüpfung kommend, nicht vom Agenten. Gib einem Agenten nur auf einem Computer eine Shell, auf dem jede dort gespeicherte Verknüpfung eine ist, deren Nutzung du ihm zutraust.

## Wohin die Antworten gehen

Was der Agent liest, geht dorthin, wohin dieser Agent es schickt. Läuft der Agent bei einem Dienst, wird das, was er aus deiner Bibliothek liest, an diesen Dienst gesendet. Das Telefon kann nicht sehen, was mit einer Antwort passiert, nachdem sie es verlassen hat. Verknüpfe einen Agenten mit diesem Wissen und entferne die Verknüpfung unter **{{label remoteLink.title}}**, wenn du fertig bist.

Das Telefon listet den Agenten als veloq agent on this computer, getrennt vom Befehl. Unter **{{label remoteLink.title}}** kannst du ihn allein entfernen.
