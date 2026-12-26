---
title: 让智能体使用你的资料库
description: veloq agent 向 AI 智能体提供什么，它给出的八种读取，以及智能体读到的内容去了哪里。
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

`veloq agent` 以 Model Context Protocol 服务器的形式，把你的资料库提供给 AI 智能体。智能体把它当作子进程启动，通过标准输入输出与它通信。服务器每次回答都要问你的手机，而且只读不写。

先用 `veloq agent --pair` 关联智能体。它会像 `veloq pair` 一样显示二维码，并向手机只申请读取权限。智能体的关联和命令的关联是分开保存的，所以手机上会分别列出。服务器使用这个关联，手机必须保持打开才能回答。

## 它提供什么

| 工具 | 返回什么 |
|---|---|
| `library` | 资料库里有什么 |
| `activities` | 一个列表，最多 {{fact agent.activities}} 个活动 |
| `activity` | 一个活动 |
| `activity_detail` | 一个活动的详情 |
| `this_week` | 本周的数据 |
| `daily_load` | 每天的负荷，范围是 1 到 365 天 |
| `wellness` | 健康状态数值 |
| `best_efforts` | 最佳成绩 |

服务器使用的协议版本是 2024-11-05。它没有任何会修改资料库的工具，所以智能体无法通过它编辑、导入或删除。

## 它受什么限制

限制来自手机。手机只授予智能体读取权限，所以来自智能体关联的任何写入都会被拒绝。如果一个关联的权限不止读取，服务器也会拒绝启动。

能运行命令的智能体，可以用同一台电脑上保存的另一个关联来运行 `veloq`。手机会把这些请求看作来自那个关联，而不是来自智能体。只有当那台电脑上保存的每个关联你都放心让它使用时，才给智能体一个 shell。

## 回答去了哪里

智能体读到的任何内容，都会去它发送的地方。如果智能体运行在某个服务上，它从你的资料库读到的内容就会发送给那个服务。回答离开之后，手机就看不到它的去向了。关联智能体时请把这一点考虑进去，用完后在 **{{label remoteLink.title}}** 里移除这个关联。

手机会把智能体列为“这台电脑上的 veloq agent”，与命令分开。在 **{{label remoteLink.title}}** 里，你可以单独移除它。
