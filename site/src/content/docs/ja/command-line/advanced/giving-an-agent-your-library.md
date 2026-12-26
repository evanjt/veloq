---
title: エージェントにライブラリを渡す
description: veloq agent が AI エージェントに提供するもの、8 つの読み取り、そしてエージェントが読んだ内容の行き先。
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
`veloq agent` は、あなたのライブラリを Model Context Protocol サーバーとして AI エージェントに提供します。エージェントがサブプロセスとして起動し、標準入出力でやり取りします。サーバーは答えを返すたびにスマホへ問い合わせ、読み取りしかしません。

先に `veloq agent --pair` でエージェントをペアリングします。`veloq pair` と同じように QR コードが表示され、スマホには読み取りだけを求めます。エージェントのペアリングはコマンド側のものとは別に保存されるので、スマホの一覧でも別々に表示されます。サーバーはこのペアリングを使い、答えを返すにはスマホを開いておく必要があります。

## できること

| ツール | 返すもの |
|---|---|
| `library` | ライブラリの中身 |
| `activities` | 一覧。最大 {{fact agent.activities}} 件のアクティビティ |
| `activity` | アクティビティ 1 件 |
| `activity_detail` | アクティビティ 1 件の詳細 |
| `this_week` | 今週の数値 |
| `daily_load` | 1 日ごとの負荷。1 日から 365 日分 |
| `wellness` | ウェルネスの値 |
| `best_efforts` | ベストエフォート |

サーバーはプロトコルバージョン 2024-11-05 で動きます。ライブラリを変更するツールはないので、エージェントがこれ経由で編集、インポート、削除をすることはできません。

## 何が制限しているか

制限しているのはスマホです。スマホはエージェントに読み取りだけを許可し、エージェントのペアリングから来た書き込みはすべて断ります。サーバー側も、読み取り以上の権限を持つペアリングでは起動を拒みます。

コマンドを実行できるエージェントは、同じコンピューターに保存された別のペアリングで `veloq` を実行することもできます。その場合、スマホから見ればエージェントではなく、そのペアリングからのリクエストです。シェルを渡すのは、そこに保存されているペアリングをすべて任せられるコンピューターだけにしてください。

## 答えの行き先

エージェントが読んだものは、そのエージェントが送った先へ届きます。エージェントがサービス上で動いているなら、ライブラリから読んだ内容はそのサービスに送られます。答えが手元を離れたあとどうなるかは、スマホからは見えません。それを踏まえてエージェントをリンクし、使い終わったら **{{label remoteLink.title}}** でリンクを削除してください。

スマホでは、エージェントはコマンドとは別に「このコンピューターの veloq agent」として一覧に出ます。**{{label remoteLink.title}}** から、エージェントだけを削除できます。
