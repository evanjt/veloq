---
title: Donner ta bibliothèque à un agent
description: Ce que veloq agent sert à un agent d'IA, les huit lectures qu'il propose, et où va ce que l'agent lit.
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

`veloq agent` sert ta bibliothèque à un agent d'IA sous la forme d'un serveur Model Context Protocol. L'agent le lance comme sous-processus et lui parle par l'entrée et la sortie standard. Le serveur demande chaque réponse à ton téléphone, et il ne fait que lire.

Commence par appairer l'agent avec `veloq agent --pair`. Il affiche un code QR, comme `veloq pair`, et demande au téléphone la lecture seule. L'appairage de l'agent est gardé à part de celui de la commande, donc le téléphone les liste séparément. Le serveur utilise cet appairage, et le téléphone doit être ouvert pour qu'il réponde.

## Ce qu'il propose

| Outil | Ce qu'il renvoie |
|---|---|
| `library` | Ce que contient la bibliothèque |
| `activities` | Une liste, de {{fact agent.activities}} activités au plus |
| `activity` | Une activité |
| `activity_detail` | Le détail d'une activité |
| `this_week` | Les chiffres de cette semaine |
| `daily_load` | La charge de chaque jour, sur 1 à 365 jours |
| `wellness` | Les valeurs de bien-être |
| `best_efforts` | Les meilleurs efforts |

Le serveur parle la version 2024-11-05 du protocole. Il n'a aucun outil qui modifie la bibliothèque, donc un agent ne peut ni modifier, ni importer, ni supprimer par son intermédiaire.

## Ce qui le limite

C'est le téléphone qui fixe la limite. Il accorde à l'agent la lecture seule, donc il refuse toute écriture venant de l'appairage de l'agent. Le serveur refuse aussi de démarrer sur un appairage qui détient plus que la lecture.

Un agent qui peut lancer des commandes peut lancer `veloq` avec un autre appairage gardé sur le même ordinateur. Le téléphone voit ces requêtes comme venant de cet appairage, pas de l'agent. Ne donne un shell à un agent que sur un ordinateur où chaque appairage gardé est de ceux que tu acceptes qu'il utilise.

## Où vont les réponses

Tout ce que l'agent lit va là où cet agent l'envoie. Si l'agent tourne sur un service, ce qu'il lit dans ta bibliothèque est envoyé à ce service. Le téléphone ne voit pas ce qu'une réponse devient une fois partie. Lie un agent en gardant cela en tête, et retire la liaison dans **{{label remoteLink.title}}** quand tu as fini.

Le téléphone liste l'agent sous le nom veloq agent on this computer, à part de la commande. Dans **{{label remoteLink.title}}**, tu peux le retirer seul.
