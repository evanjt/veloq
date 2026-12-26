---
title: Bloqueio do app
description: O que o bloqueio do app impede, o que ele deixa aberto e como ligar.
sidebar:
  order: 10
translatedFrom: 5d68c35dbb147de0a785473d1eacc38f271d8732
claims:
  - says: App lock asks the phone's own unlock, and Veloq keeps no passcode of its own.
    proof: src/shared/app/deviceAuthentication.ts#appUnlock
  - says: Turning the lock on or off, or choosing a longer time away, asks for the unlock first, and a refusal changes nothing.
    proof: src/features/settings/components/AppLockSection.tsx#AppLockSection
  - says: The lock is a cover over the screens. The library file is plain SQLite and is not encrypted by the app.
    proof: modules/veloqrs/rust/veloqrs/Cargo.toml
  - says: The recorder is never covered, so a recording can be paused and saved while Veloq is locked.
    proof: src/shared/app/appLock.ts#lockCovers
  - says: A linked computer or browser can read while Veloq is locked, and cannot write until it is unlocked.
    proof: src/shared/app/appLock.ts#isFrontUnlocked
  - says: On Android 12 and older the lock blocks screenshots of Veloq while it is on.
    proof: modules/veloq-app-lock/android/src/main/java/com/veloq/applock/PictureRule.kt#pictureRule
  - says: With no screen lock set, the library and the recovery key are open to anyone holding the phone.
    proof: src/features/settings/hooks/useScreenLock.ts#useScreenLock
  - says: The storage note and the recovery key screen say whether the phone has a screen lock, and say nothing when the lock cannot be read.
    proof: src/features/settings/components/StorageStatsPanel.tsx#DeviceLockLine
---

O bloqueio do app pede seu rosto, sua digital ou a senha do telefone quando você abre o Veloq. Ele vem desligado até você ligar, e nada no Veloq pede que você faça isso.

## Ligar

Abra **{{label settings.title}}**, depois **{{label appLock.settings.title}}** em **{{label settings.groupKeeps}}**. Ligue **{{label appLock.settings.switch}}**.

{{walk settings-app-lock}}

Primeiro o telefone confirma que é você. Desligar, ou escolher um tempo maior fora do app, pede de novo. Se você recusar, nada muda. Um telefone sem bloqueio de tela não consegue usar o recurso: defina antes uma senha, PIN ou padrão.

Escolha por quanto tempo o Veloq pode ficar em segundo plano antes de pedir de novo: toda vez que você voltar, ou depois de 1, 5 ou 15 minutos. O padrão é 1 minuto. Fechar o app sempre pede.

## O que ele impede

Quem estiver com o seu telefone desbloqueado não consegue olhar o Veloq. As telas ficam escondidas, e a imagem do Veloq no seletor de apps também.

## O que ele não impede

- **Os arquivos.** Ele esconde telas. Não criptografa a biblioteca no telefone.
- **Gravação.** O gravador nunca é coberto. Você pode pausar, parar e salvar uma atividade sem desbloquear. Os ajustes de sensores e de armazenamento continuam esperando.
- **Widgets e notificações.** Mostram o que você escolheu para eles.
- **Computadores e navegadores vinculados.** Continuam podendo ler. Não podem mudar nada até você desbloquear o Veloq.
- **Capturas de tela no Android 12 e anteriores.** Com o bloqueio ligado, o telefone não consegue fazer capturas do Veloq. Versões mais novas do Android não são afetadas.

## O bloqueio do telefone e a biblioteca

O Veloq não criptografa o arquivo da biblioteca. O que protege a biblioteca de quem pegar o seu telefone é o bloqueio de tela dele. A nota embaixo da barra de armazenamento em **{{label settings.storage}}** diz em qual caso você está.

Sem bloqueio de tela, qualquer pessoa com o telefone na mão pode abrir o Veloq e ler a biblioteca. Também pode mostrar a chave de recuperação, que não pede nada. Defina uma senha, PIN ou padrão para impedir isso.

O bloqueio não impede:

- **Um telefone com root**, ou um software com o mesmo acesso do Veloq.
- **Um software rodando como o Veloq.** Ele lê tudo o que o Veloq lê.
- **Equipamento especial**, usado num telefone desbloqueado desde a última reinicialização.

## O bloqueio do próprio iPhone

Um iPhone recente também pode exigir Face ID para qualquer app, a partir da Tela de Início. Esse bloqueio é separado deste. Ele também deixa o conteúdo do app fora das prévias de notificação, como o guia da Apple sobre [bloquear ou ocultar um app](https://support.apple.com/guide/iphone/lock-or-hide-an-app-iph00f208d05/ios) descreve. O bloqueio do Veloq não mexe nas notificações.
