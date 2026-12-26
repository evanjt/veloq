---
title: 自分のリレーを動かす
description: 自分で動かすリレーでスマホとコンピューターを引き合わせる方法、それで何が変わり、何が Veloq のものに残るか。
sidebar:
  order: 4
translatedFrom: d2b37f0fb4bffa0309506bf390410a5026465601
claims:
  - says: A relay introduces the two devices and carries no library data.
    proof: src/i18n/locales/en-GB.json#relayHint
  - says: veloq relay listens on every network address of the computer, on a port set by its listen flag.
    proof: modules/veloqrs/rust/veloq-cli/src/args.rs#RELAY_LISTEN
  - says: A relay address is a ws or wss address with a host and a path ending in a slash.
    proof: modules/veloqrs/rust/veloq-link/src/endpoints.rs
  - says: An invitation carries the relay choice to the phone so both ends meet at the same place.
    proof: modules/veloqrs/rust/veloq-link/src/endpoints.rs
  - says: veloq relay serves wss when given a PEM certificate chain and key, and refuses one without the other.
    proof: modules/veloqrs/rust/veloq-cli/src/args.rs#RelayCli
  - says: The phone's Relay address and STUN server fields are under Advanced on the Linked devices screen, and a blank field returns to Veloq's.
    proof: src/i18n/locales/en-GB.json#relayHint
  - says: The phone checks a relay address it is given and says whether it answered.
    proof: src/i18n/locales/en-GB.json#relayAnswered
  - says: veloq connect serves the Connect page from the computer itself, on a port that stays the same between runs, and the browser keeps its pairing per address.
    proof: modules/veloqrs/rust/veloq-cli/src/serve.rs#DEFAULT_PORT
  - says: The command's relay has no wake route, and the phone registers wakes only with Veloq's own helper server.
    proof: modules/veloqrs/rust/veloq-link/src/relay.rs
  - says: Veloq's helper server answers wake requests only for the origins it lists.
    proof: oauth-proxy/src/link/wake.ts#WAKE_ORIGINS
  - says: Each release attaches a zip of the Connect page to host elsewhere.
    proof: .github/workflows/release.yml
---
`{{fact hosts.relay}}` にある Veloq のリレーは、スマホとコンピューターを引き合わせるヘルパーです。見えるのは、出会うあいだの設定メッセージと両側のアドレスだけで、そのあとは身を引き、ライブラリがここを通ることはありません。それでも使いたくなければ、自分で動かせます。

## リレーの役割

2 つのデバイスのあいだで設定メッセージを渡すだけで、それ以外は何もしません。リレーはライブラリのデータを運びません。引き合わされたあとで 2 つのデバイスが直接の経路を見つけられなければ、リンクは失敗します。

## 動かす

両方のデバイスから届くコンピューターで、次を実行します。

```
veloq relay
```

スマホに渡すアドレスが、末尾のスラッシュ付きで表示されます。`--listen` で待ち受けるアドレスとポートを選べます。指定しなければ、リレーはコンピューターのすべてのネットワークアドレスで、ポート 8787 を使います。

別のプログラムなしで TLS 経由で届くようにするには、証明書チェーンとその鍵を、どちらも PEM ファイルで渡します。

```
veloq relay --cert chain.pem --key key.pem
```

すると同じポートで `wss` を提供し、スマホに入力する `wss://` アドレスを示します。アドレスには、証明書が対象とする名前を使ってください。片方だけの指定は拒否されます。リレーは証明書の更新も取得もしないので、ファイルを入れ替えたら再起動してください。

スマホで **{{label remoteLink.title}}** を開き、**{{label remoteLink.advancedTitle}}** を開いて、**{{label remoteLink.relayLabel}}** にアドレスを入力します。スマホがそれを確認し、**{{label remoteLink.relayAnswered}}** か **{{label remoteLink.relayNoAnswer}}** と伝えます。欄を空にすると、Veloq のリレーに戻ります。**{{label remoteLink.stunLabel}}** は STUN サーバーについて同じように働き、`host:port` の形で入力します。

{{walk settings-linked-devices}}

招待には、スマホが選んだリレーが一緒に入っているので、両側は同じ場所で出会います。コンピューターが `veloq pair --relay` で自分用のリレーを指定した場合も、同じ方法でスマホに伝わります。

## ページを自分で配信する

Connect ページは静的ファイルの集まりなので、これも自分で配信できます。

`veloq connect` は、あなたのコンピューターからページを配信し、ブラウザーで開きます。ページは、そのコマンドをビルドしたときのものです。別のポートを指定しない限り、ポートは {{fact connect.port}} のままです。ブラウザーはペアリングをアドレスごとに保存するので、ポートが変わると毎回ペアリングのやり直しになるからです。自分のアドレスで配信するページは、`veloq.fit/connect` で作ったリンクとは別の、独立したリンクです。訪れるたびにホストから Web ページを読み込みたくないなら、このコピーが向いています。変わるのは、コマンドの新しいバージョンをインストールしたときだけです。

各リリースにはページを zip として添付しているので、自分のサーバーに置くこともできます。リリースのワークフローは添付するすべてのファイルを証明しているので、`gh attestation verify <file> --repo <owner>/<repo>` でダウンロードしたファイルを確認できます。クレートレジストリから `cargo install` でビルドしたコピーは証明されません。

## Veloq のヘルパーサーバーに残るもの

自分のリレーに移らないものが 2 つあります。

- **ウェイク。** 自分のリレーはデバイスを引き合わせるだけで、ウェイクの経路を持ちません。スマホはウェイクを Veloq のヘルパーサーバーにだけ登録し、サーバーは自分が挙げたオリジンからのウェイク要求にだけ答えます。Veloq のヘルパーサーバーは、自分のページと、既定のポートで動く `veloq connect`（`127.0.0.1` か `localhost`）のウェイクに答えます。それ以外のオリジンのページは、選んだポートでのそのコピーも含め、閉じている Veloq を起こせず、アプリがスマホで開いているあいだだけ読み取れます。ウェイクのしくみは[リンクが送るもの](../what-the-link-sends/)で説明しています。
- **https のページ。** 安全なアドレスで読み込んだページは、安全なソケットしか開けません。そのため、そうしたページには `wss` アドレスのリレーを用意してください。`veloq relay` を `--cert` と `--key` 付きで動かすか、手前に TLS プロキシを置きます。

自分で動かすリレーは、それが動くマシンと同じだけのプライバシーしかありません。設定メッセージは読めてしまい、そこには両側のアドレスが含まれます。ただ、チャンネルは 2 つのデバイスのあいだで暗号化されているので、ライブラリは読めません。
