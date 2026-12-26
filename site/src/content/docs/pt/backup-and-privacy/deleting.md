---
title: Apagando seus dados
description: Sair da conta, apagar a biblioteca neste telefone e o que cada opção mantém.
sidebar:
  order: 7
translatedFrom: 931148c869378258849ffba3edf4ef9d771136ad
claims:
  - says: Remove this source takes one source off the library and keeps every activity and figure it brought.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/library/sources.rs#remove_source
  - says: With no other source connected, Sign out keeps the library on the phone and removes the credentials of the source it signed in through.
    proof: src/shared/app/AuthStore.ts#signOut
  - says: With another source connected, Sign out removes the source it signed in through and the library stays open on the others.
    proof: src/shared/app/AuthStore.ts#signOut
  - says: Removing intervals.icu can also end Veloq's access at intervals.icu, and the confirm says so.
    proof: src/shared/app/AuthStore.ts#removeSource
  - says: The confirm for Sign out names the source it removes and the sources that stay.
    proof: src/features/settings/components/LibraryActionsSection.tsx#LibraryActionsSection
  - says: Delete library signs out and deletes the library on the phone, and the confirm lists what comes back, what is deleted and what is kept.
    proof: src/shared/storage/wipeInventory.ts#WIPE_INVENTORY
  - says: Recordings made on the phone are kept by a wipe.
    proof: src/shared/storage/wipeInventory.ts#WIPE_INVENTORY
  - says: The confirm names the backups already saved to a folder, a server, Google Drive or iCloud Drive, which the wipe leaves where they are.
    proof: src/shared/storage/wipeInventory.ts#savedElsewhereText
  - says: Delete library offers to back up first.
    proof: src/features/settings/components/LibraryActionsSection.tsx#backUpFirst
---

São três ações, e só a última apaga a sua biblioteca.

{{gallery library-actions signed-in}}

## {{label sources.remove}}

Tira uma fonte da biblioteca: intervals.icu, uma chave da Garmin, arquivos importados ou o repositório de saúde do telefone. Toda atividade e todo número que ela trouxe continuam na biblioteca e seguem contando nas suas seções, recordes e no mapa de calor. A confirmação diz o que para, como treinos planejados, envios e alertas enquanto o Veloq está fechado. Remover o intervals.icu também pode encerrar o acesso do Veloq no intervals.icu, e a confirmação avisa.

## {{label settings.signOut}}

Tira você da fonte pela qual entrou. Sem nenhuma outra fonte conectada, suas atividades, seções e configurações ficam no telefone, então entrar de novo na mesma conta é rápido e funciona sem rede.

Com outra fonte conectada, o logout remove a fonte pela qual você entrou, do mesmo jeito que {{label sources.remove}}. A biblioteca continua aberta nas outras, e a confirmação cita quais são.

## {{label settings.deleteLibrary}}

Faz o logout e apaga a biblioteca neste telefone. Não dá para desfazer. Antes de qualquer coisa, ele mostra uma lista em quatro partes:

- o que volta quando você entra de novo, como as atividades do intervals.icu e as seções encontradas nelas
- o que é apagado de vez, como suas alterações em atividades, rótulos, limiares e zonas, nomes e edições de seções, a configuração de backup, a chave de recuperação dos backups, sensores pareados, treinos de força e navegadores vinculados
- o que fica no telefone, que são as atividades que você gravou nele
- backups já salvos numa pasta, num servidor, no Google Drive ou no iCloud Drive, que o apagamento deixa onde estão. A lista só os cita quando há um backup em um desses lugares

Leia a parte do meio. É a que importa. Se você quiser uma cópia antes, a confirmação oferece um backup primeiro e depois pergunta de novo. Se já existe um backup numa pasta, num servidor, no Google Drive ou no iCloud Drive e você não digitou a chave de recuperação de volta para conferir, a confirmação oferece **{{label alerts.disconnectAndClearShowKey}}** primeiro. Guarde a chave antes de apagar, porque o telefone a esquece e um backup guardado em outro lugar só abre com uma cópia que você salvou. Para ver o que um backup contém e para onde ele vai, abra **{{label backup.title}}**.

{{walk settings-backup}}

## O que isto não alcança

Um backup que você já colocou numa pasta, num servidor, no Google Drive ou no iCloud Drive continua onde você o colocou. Sair do Google Drive deixa os backups lá, e o Veloq continua na lista de conexões da sua conta Google até você removê-lo por lá. Remover o app, ou apagar os dados ocultos do app nas configurações do Drive, é o que apaga os backups. Apague-os onde estão.

Os dados que nós guardamos são poucos: o proxy de login e o token de push do seu dispositivo. [Apague seus dados do Veloq](/delete-data/) explica como pedir que sejam removidos.
