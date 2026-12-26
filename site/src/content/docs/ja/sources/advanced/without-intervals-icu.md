---
title: intervals.icu なしで使えるもの
description: サインインの方法ごとにできること、そして intervals.icu のアカウントが必要なもの。
sidebar:
  order: 3
translatedFrom: 062380e143bee7311faf881a1c2b60d69dbbc629
claims:
  - says: Each way of signing in is one of intervals.icu with OAuth, intervals.icu with an API key, a Garmin key, imported files alone, or the demo.
    proof: src/shared/app/source/index.ts#SOURCES
  - says: Only the intervals.icu sign-ins have pages of their own to send you to.
    proof: src/shared/app/source/index.ts#links
  - says: A push token is registered only with an OAuth sign-in, since the server proves the athlete with an OAuth token alone.
    proof: src/shared/app/source/index.ts#remotePush
  - says: The phone announces an activity that arrives without your action where a source delivers activities in the background, which is an intervals.icu push or a Garmin pull.
    proof: src/shared/app/source/index.ts#localNotify
  - says: An OAuth grant carries scopes, so writing needs a write scope it may lack.
    proof: src/shared/app/source/index.ts#scoped
  - says: A new recording stays on the device when no credential that can upload is held, when the grant has no write permission, or when you turned automatic upload off.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/recording_destination.rs#FfiKeptReason
  - says: Soreness, fatigue, stress, mood and motivation come from intervals.icu alone, and fitness, fatigue, form and eFTP come from intervals.icu alone, blank without it.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness_resolve.rs#PRECEDENCE
  - says: A library of imported files has no account, no credential and no connector.
    proof: src/shared/app/source/index.ts#files
---
Veloq を使うのに、intervals.icu のアカウントは要りません。ライブラリはスマホにあり、Garmin キー、アクティビティファイル、記録したアクティビティ、スマホ自身のヘルスストアが、それぞれライブラリを満たせます。アカウントがないと変わるのは、アカウントがあなたのためにしていたことです。

## 各入口でできること

| | 専用のページを開く | プッシュ通知 | 届いたアクティビティの通知 | 書き込みにスコープが必要 |
|---|---|---|---|---|
| {{label settings.authOAuth}} | {{fact sources.oauth.sitePages}} | {{fact sources.oauth.remotePush}} | {{fact sources.oauth.localNotify}} | {{fact sources.oauth.scoped}} |
| {{label settings.authApiKey}} | {{fact sources.apiKey.sitePages}} | {{fact sources.apiKey.remotePush}} | {{fact sources.apiKey.localNotify}} | {{fact sources.apiKey.scoped}} |
| {{label settings.authGarmin}} | {{fact sources.garmin.sitePages}} | {{fact sources.garmin.remotePush}} | {{fact sources.garmin.localNotify}} | {{fact sources.garmin.scoped}} |
| {{label filesSource.authLabel}} | {{fact sources.files.sitePages}} | {{fact sources.files.remotePush}} | {{fact sources.files.localNotify}} | {{fact sources.files.scoped}} |
| {{label settings.authDemo}} | {{fact sources.demo.sitePages}} | {{fact sources.demo.remotePush}} | {{fact sources.demo.localNotify}} | {{fact sources.demo.scoped}} |

この表は、サイトのビルド時にコードから読み取られます。

持っている各ソースは、アカウントのページの 1 行になります。Garmin キーだけだと、次のように見え、ほかの入口は、これから加えられます。

{{gallery sources-list added-source}}

## Garmin と intervals.icu を一緒に

両方を同時に接続できます。最初の画面の **{{label login.startBoth}}** から、または、あとから Garmin コネクターから接続します。Garmin キーは、intervals.icu のサインインの隣に加わり、それを置き換えることはありません。各種類の数値を、どのソースから、どの順に試すかは、[どの数値が採用されるか](../which-figure-wins/)にあります。

両方が接続されているときは、intervals.icu のプッシュが通知で、Garmin の取得が、まだ届いていないアクティビティを埋めます。最初の画面には、各スタートが何をもたらすかが一覧されています。

## それが意味すること

- **ページ。** 専用のサイトに案内できるのは、intervals.icu の 2 つのサインインだけです。Garmin キー、ファイル、デモにはありません。
- **プッシュ。** プッシュ通知には OAuth のサインインが必要です。サーバーがあなたを証明するのは、OAuth のトークンだけだからです。API キーでは登録できません。
- **アクティビティの通知。** ソースがバックグラウンドでアクティビティを届けるときは、スマホ自身が新しいものを知らせます。これは intervals.icu のプッシュで、OAuth のサインインにはあり、API キーにはありません。あるいは Garmin の取得です。トークンは要りません。
- **書き込み。** OAuth のサインインにはスコープがあり、アクティビティをアップロードするには、許可していないかもしれない書き込みスコープが必要です。

## アカウントなしで記録する

記録したアクティビティは、どのサインインでも、スマホに保存されます。intervals.icu に送られるのは、アップロードできる認証情報があり、許可が書き込みを認め、自動アップロードがオンのときだけです。そうでなければ、デバイスに残ります。アップロードの再試行のしかたは、[同期のしくみ](../how-sync-works/)にあります。

## 数値

intervals.icu がないと、負荷、フィットネス、疲労、フォーム、ランプレート、eFTP は空欄です。[どの数値が採用されるか](../which-figure-wins/)を見てください。5 つの自己申告の値（筋肉痛、疲労感、ストレス、気分、やる気）には、ほかのソースがないので、その日には何も出ません。intervals.icu のないライブラリで何が表示されるかは、[誰の数字か](../../../fitness/whose-number-it-is/)にあります。

## 変わらないもの

ルートとセクション、マップ、グラフは、ライブラリのアクティビティからスマホ上で計算されるので、アクティビティがどこから来たかには左右されません。
