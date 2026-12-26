---
title: Quando o vínculo não se forma
description: O que cada mensagem da página significa, e o que fazer a respeito.
sidebar:
  order: 5
translatedFrom: f82f5a47e2284351352743020d27e82c38931bba
claims:
  - says: Writes need Veloq in front on the phone, and a write while it is locked answers that the phone is locked.
    proof: modules/veloqrs/rust/veloqrs/src/remote/service.rs#PHONE_LOCKED
  - says: A wake lets the phone answer reads for a short window while Veloq is not open.
    proof: src/features/settings/lib/deviceLink/remoteLink.ts#WAKE_WINDOW_MS
  - says: There is no relay of data, so if the two devices cannot form a direct path the link does not work.
    proof: modules/veloqrs/rust/veloq-link/src/lib.rs
  - says: A link code lasts two minutes and can be used once.
    proof: modules/veloqrs/rust/veloq-link/src/pairing.rs#PAIRING_TTL_SECS
  - says: A link lapses after thirty days without a connection.
    proof: modules/veloqrs/rust/veloq-link/src/pairing.rs#LINK_TTL_SECS
  - says: A page and a phone that do not speak the same version of the link say which one to update.
    proof: web/connect/link.ts
  - says: Clearing the browser's data makes the page forget its link.
    proof: web/connect/session.ts
---

Quase tudo que dá errado no Connect é uma de três coisas: o celular não está aberto, o código venceu, ou os dois dispositivos não se encontram. As mensagens abaixo são as palavras que aparecem na página e no celular.

{{walk connect-read-errors}}

## A página e o celular

| Você vê | Significa | O que fazer |
|---|---|---|
| **Open Veloq on your phone and keep it unlocked** | O celular não está respondendo. | Abra o Veloq e deixe na frente. A página conecta sozinha. |
| **Open Veloq on your phone to change this** | Leituras podem vir da cópia ou de um despertar curto, mas uma mudança precisa do app na frente. | Abra o Veloq no celular e faça de novo. |
| **Needs your phone** | Essa página não está na cópia deste computador. | Abra o Veloq no celular. |
| **Not a valid link code, or it has expired**, no celular | O código tem mais de {{fact link.pairingSeconds}} segundos, ou já foi usado. | Pegue um código novo na página e escaneie de novo. |
| **Update Veloq on your phone** | O celular é mais antigo do que a página entende. | Atualize o Veloq e recarregue a página. |
| **Reload this page** | O celular é mais novo do que a página. | Recarregue. Se continuar, a página mais nova ainda não está no ar. |
| **This browser cannot link to the phone** | O navegador não consegue fazer a conexão nem guardar a chave dele. | Use um Chrome, Edge ou Firefox atual. |
| **This browser forgot its link** | Os dados guardados dele foram apagados. | Escaneie de novo. |

{{walk connect-phone-behind}}

## Vinculado, mas a página está esperando

Um vínculo precisa do celular aberto para quase tudo. Ler pela cópia funciona sem ele, e um push pode acordar o celular por alguns segundos para trazer o que mudou. Gravações, importações e exportações sempre precisam do Veloq aberto e na frente.

No iPhone, um despertar que não é entregue mostra uma notificação para você tocar.

Depois que você se desconecta no celular, ou quando o celular ficou fora de alcance por um tempo, a página oferece **Notify phone**. Ela pede ao auxiliar que mostre uma notificação no celular, que você toca para abrir o Veloq. A página diz quando o pedido foi enviado. O auxiliar permite uma notificação dessas por dia para cada vínculo, então um segundo toque no mesmo dia é recusado e a página avisa.

## Os dois dispositivos não se encontram

O Veloq não usa servidor para carregar os seus dados. Os dispositivos se encontram por um auxiliar que os apresenta e depois conversam direto. Se nenhum caminho direto se forma, o vínculo não funciona, e não há relay de reserva.

- Coloque os dois na mesma rede Wi-Fi primeiro. O conselho da própria página quando ela não alcança o celular é o mesmo.
- Em **{{label remoteLink.title}}**, **{{label remoteLink.advancedTitle}}**, confira se **{{label remoteLink.directTitle}}** está ligado. Por padrão está. O celular mostra ali cada endereço em que responde, cada um com o seu **{{label remoteLink.directAddressCopy}}**.
- Numa VPN, o celular tem mais de um endereço, e o computador alcança só alguns. Quando a página diz que o celular não respondeu, ela oferece uma caixa para um endereço: digite um dos que o celular mostra, e a página disca para ele na hora. O comando `veloq` aceita o mesmo endereço com `--phone ADDR:PORT`.
- Uma rede de trabalho ou de visitantes que isola os dispositivos entre si bloqueia o caminho direto.
- Alcançar um computador de casa a partir de um celular em dados móveis não foi medido, então o Veloq não promete isso.

## Um vínculo que se foi

Um vínculo expira depois de {{fact link.idleDays}} dias sem conexão. Aí a página precisa de um novo escaneamento. Você também pode remover um navegador no celular, em **{{label remoteLink.title}}**, e a página vai pedir para ser vinculada de novo.

[Vincular um computador](../linking-a-computer/) tem os passos.
