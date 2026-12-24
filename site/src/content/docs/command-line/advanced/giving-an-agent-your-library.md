---
title: Giving an agent your library
description: What veloq agent serves to an AI agent, the eight reads it offers, and where what an agent reads goes.
sidebar:
  order: 3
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

`veloq agent` serves your library to an AI agent as a Model Context Protocol server. The agent starts it as a subprocess and talks to it over standard input and output. The server asks your phone for each answer, and it only reads.

Pair the agent first with `veloq agent --pair`. It shows a QR code, as `veloq pair` does, and asks the phone for reading alone. The agent's pairing is kept apart from the command's, so the phone lists them separately. The server uses that pairing, and the phone has to be open for it to answer.

## What it offers

| Tool | What it returns |
|---|---|
| `library` | What the library holds |
| `activities` | A list, at most {{fact agent.activities}} activities |
| `activity` | One activity |
| `activity_detail` | The detail of one activity |
| `this_week` | This week's figures |
| `daily_load` | The load of each day, for 1 to 365 days |
| `wellness` | Wellness values |
| `best_efforts` | The best efforts |

The server speaks protocol version 2024-11-05. It has no tool that changes the library, so an agent cannot edit, import or delete through it.

## What limits it

The phone is the limit. It grants the agent reading alone, so it refuses any write that comes from the agent's pairing. The server also refuses to start on a pairing that holds more than reading.

An agent that can run commands can run `veloq` with another pairing kept on the same computer. The phone sees those requests as coming from that pairing, not from the agent. Give an agent a shell only on a computer where every pairing kept there is one you trust it to use.

## Where the answers go

Whatever the agent reads goes wherever that agent sends it. If the agent runs on a service, what it reads from your library is sent to that service. The phone cannot see what happens to an answer after it has left. Link an agent with that in mind, and remove the link under **{{label remoteLink.title}}** when you are done.

The phone lists the agent as veloq agent on this computer, apart from the command. Under **{{label remoteLink.title}}** you can remove it alone.
