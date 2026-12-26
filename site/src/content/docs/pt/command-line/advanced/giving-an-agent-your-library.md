---
title: Dando a um agente a sua biblioteca
description: O que o veloq agent serve a um agente de IA, as oito leituras que ele oferece e para onde vai o que um agente lê.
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

`veloq agent` serve a sua biblioteca a um agente de IA como um servidor do Model Context Protocol. O agente o inicia como subprocesso e conversa com ele pela entrada e saída padrão. O servidor pergunta ao seu celular a cada resposta, e só lê.

Primeiro, pareie o agente com `veloq agent --pair`. Ele mostra um QR code, como o `veloq pair`, e pede ao celular só o direito de leitura. O pareamento do agente fica separado do pareamento do comando, então o celular lista os dois em separado. O servidor usa esse pareamento, e o celular precisa estar aberto para responder.

## O que ele oferece

| Ferramenta | O que devolve |
|---|---|
| `library` | O que a biblioteca contém |
| `activities` | Uma lista, de no máximo {{fact agent.activities}} atividades |
| `activity` | Uma atividade |
| `activity_detail` | O detalhe de uma atividade |
| `this_week` | Os números desta semana |
| `daily_load` | A carga de cada dia, de 1 a 365 dias |
| `wellness` | Valores de bem-estar |
| `best_efforts` | Os melhores esforços |

O servidor fala a versão 2024-11-05 do protocolo. Ele não tem nenhuma ferramenta que altere a biblioteca, então um agente não consegue editar, importar nem apagar por ele.

## O que o limita

O limite é o celular. Ele concede ao agente só o direito de leitura, então recusa qualquer escrita que venha do pareamento do agente. O servidor também se recusa a iniciar com um pareamento que tenha mais do que leitura.

Um agente que pode rodar comandos pode rodar o `veloq` com outro pareamento guardado no mesmo computador. O celular vê esses pedidos como vindos desse pareamento, não do agente. Dê um shell a um agente só num computador em que todo pareamento guardado ali seja um que você confia que ele use.

## Para onde vão as respostas

Tudo o que o agente lê vai para onde esse agente o enviar. Se o agente roda num serviço, o que ele lê da sua biblioteca é enviado a esse serviço. O celular não vê o que acontece com uma resposta depois que ela sai. Vincule um agente tendo isso em mente, e remova o vínculo em **{{label remoteLink.title}}** quando terminar.

O celular lista o agente como veloq agent on this computer, separado do comando. Em **{{label remoteLink.title}}** você pode removê-lo sozinho.
