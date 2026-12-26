---
title: バックアップとプライバシー
description: ライブラリを安全に守り、別の端末へ移し、外へ取り出し、削除する方法。
sidebar:
  order: 1
translatedFrom: 9ad05c09df70194a918a457bf33e5f1ba6648bbf
claims:
  - says: Backups, exports and a restore are made on the phone, and a backup is written only to a destination you set up.
    proof: src/features/settings/components/backup/BackupDestinations.tsx
  - says: Nothing leaves the phone as a backup until the recovery key is saved.
    proof: src/features/settings/lib/backup/backupLeadAction.ts#backupLeadAction
  - says: Until the recovery key is saved, an export offers the decrypted file only.
    proof: src/features/settings/components/ExportFormSheet.tsx#ExportFormSheet
---

ライブラリはあなたの端末の中にあります。だから、別のコピーを作らない限り、端末が唯一のコピーです。このトピックでは、コピーの作り方、取り戻し方、外へ取り出し方、削除の仕方を説明します。

ここで必要なアカウントはありません。トレーニングのデータを私たちが預かることもありません。バックアップの行き先は、あなたが選んだ場所です。

## まずはここから

- [5 分でわかる](in-five-minutes/)：「バックアップと復元」画面と、最初に求められるたった 1 つのこと。
- [リカバリーキー](recovery-key/)：何なのか、どこに保管するか、なくしたらどうなるか。
- [別の端末へ移す](moving-phones/)：ライブラリを取り戻す手順。
- [端末をなくしたとき](if-your-phone-is-lost/)：端末が手元にないとき、何をどの順で止めるか。
- [データをエクスポートする](exporting/)：保管でき、パソコンで開け、人に渡せるファイル。
- [自宅を除外する](leaving-home-out/)：共有するトラックから自宅の場所を外す方法。
- [データを削除する](deleting/)：サインアウトと、ライブラリの消去。
- [自宅サーバーの証明書](home-server-certificate/)：自宅の WebDAV や Nextcloud サーバーの証明書を信頼する方法。
- [うまくいかないとき](when-something-goes-wrong/)：バックアップが出すメッセージと、その意味。
