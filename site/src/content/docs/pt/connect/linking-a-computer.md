---
title: Vincular um computador
description: Escaneie um código e um navegador pode ler a sua biblioteca. O que tocar em cada ponta, o que o app pergunta e como desfazer.
sidebar:
  order: 2
translatedFrom: 295030c1752493f652d1075a93468799bcc89471
claims:
  - says: A removed computer's name and its changes stay for ninety days unless cleared, and its deletes, imports and exports stay for ninety days.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/link/devices.rs#REMOVED_KEEP_DAYS
  - says: Connect is not behind an experimental switch, and Linked devices is always in Settings.
    proof: src/features/settings/screens/SettingsTabScreen.tsx
  - says: A link code lasts two minutes and can be used once.
    proof: modules/veloqrs/rust/veloq-link/src/pairing.rs#PAIRING_TTL_SECS
  - says: A link lapses after thirty days without a connection, and each connection renews it.
    proof: modules/veloqrs/rust/veloq-link/src/pairing.rs#LINK_TTL_SECS
  - says: The phone asks what the browser may do before anything is shared, reading is always given, and deleting starts off.
    proof: src/features/settings/components/PairingAskSheet.tsx
  - says: The page keeps a copy of the library in the browser unless the athlete turns that off, and anyone who can use that browser can read it.
    proof: web/connect/session.ts#KEEP_COPY
  - says: A browser that is unlinked from the page can also be removed from the phone, and the phone can remove it on its own.
    proof: web/connect/shell/AccountMenu.tsx
  - says: The page says to use a current Chrome, Edge or Firefox where it cannot link.
    proof: src/i18n/locales/en-GB.json#unsupported
  - says: A day after a computer is linked, the phone posts one notification that names it and when it was linked, and removing the computer cancels that notification.
    proof: src/features/settings/lib/notifications/notificationService.ts#scheduleLinkNotice
---

O Connect põe a sua biblioteca num navegador no computador, enquanto a biblioteca em si continua no seu celular. Vincular é o único passo que precisa vir antes. Leva um minuto, e não há conta para criar.

## No computador

Abra **veloq.fit/connect** num Chrome, Edge ou Firefox atual. A página mostra um QR code e três passos.

{{walk connect-link}}

## No celular

Abra **{{label settings.groupKeeps}}** nos Ajustes, depois **{{label remoteLink.title}}**.

{{walk settings-linked-devices}}

Toque em **{{label remoteLink.link}}**. A câmera abre como **{{label remoteLink.scanTitle}}**. Aponte para o código no computador. O celular aceita um código por {{fact link.pairingSeconds}} segundos e uma única vez. A página desenha um novo enquanto espera, e um código já usado ou vencido é recusado.

## O que o app pergunta

Antes de qualquer coisa ser compartilhada, o celular pergunta o que o navegador pode fazer. Ler a sua biblioteca é sempre concedido. Os outros são chaves, mostradas para os direitos que o navegador pediu, e a página pede todos eles. Editar e importar começam ligados, e apagar começa desligado:

- **{{label remoteLink.allowEdit}}** deixa renomear e alterar ajustes e seções.
- **{{label remoteLink.allowImport}}** deixa trazer arquivos de atividade.
- **{{label remoteLink.allowDelete}}** deixa remover seções, treinos de força e etiquetas. Nenhum direito apaga uma atividade.

Toque em **{{label remoteLink.confirm}}** para vincular, ou em **{{label remoteLink.decline}}** para parar. O navegador é identificado pela marca e pelo sistema, como Chrome no Windows. Você pode renomeá-lo depois.

Depois que o vínculo é feito, o celular pode perguntar se o Veloq pode enviar notificações. É assim que um navegador vinculado pergunta ao celular o que mudou quando o Veloq não está aberto.

Um dia depois de um computador ser vinculado, o celular manda uma notificação que cita o nome dele e o dia em que foi vinculado. Tocar nela abre a página desse computador, onde fica {{label remoteLink.remove}}. Remover o computador cancela a notificação.

## O que ele pode ver

Um navegador vinculado pode ler tudo na sua biblioteca que os direitos dele permitirem, e o celular mostra quem está lendo enquanto isso acontece. Não há cópia num servidor do Veloq. Por padrão, a página guarda uma cópia no navegador para continuar abrindo quando o celular está longe, e o menu da conta tem uma chave para não guardar nenhuma. A cópia é criptografada com uma chave guardada no mesmo armazenamento do navegador, então é tão privada quanto a conta e o disco daquele computador: quem puder usar aquele navegador pode lê-la. Num computador compartilhado, vincule só por uma sessão ou desligue a cópia. O detalhe do que atravessa o link está em [o que o link envia](../advanced/what-the-link-sends/).

## Quanto tempo dura

Um vínculo expira depois de {{fact link.idleDays}} dias sem conexão, e cada conexão o renova. Um computador que você usa toda semana continua vinculado. Um que você deixa parado por uma estação pede um novo escaneamento.

## Desfazendo um vínculo

Qualquer uma das pontas pode encerrá-lo.

- No computador, abra o menu da conta e escolha **{{label connectPage.unlink}}**. Enquanto o celular estiver conectado, uma caixa oferece remover também do celular. Se não, o celular larga o navegador quando o vínculo expira, ou você o remove por lá. A página apaga as chaves e a cópia dela de qualquer jeito.
- No celular, abra **{{label remoteLink.title}}**, escolha o dispositivo e **{{label remoteLink.remove}}**. A página apaga a cópia dela na próxima vez que alcançar o celular, ou quando o vínculo expirar.

Nada no seu celular é apagado por nenhuma das duas.

Um computador removido vai para **{{label remoteLink.removedTitle}}**, no fim da lista, com o que ele alterou. O nome dele fica por até {{fact link.removedKeepDays}} dias, a menos que você toque em **{{label remoteLink.removedClear}}**. As exclusões, importações e exportações que ele fez também ficam por {{fact link.removedKeepDays}} dias.

## Se não vincular

Veja [quando o vínculo não se forma](../when-the-link-does-not-form/).
