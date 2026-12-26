---
title: Formas de entrar
description: Todas as formas de trazer suas atividades para o Veloq, e o que cada uma oferece.
sidebar:
  order: 2
translatedFrom: fb7bf0d474c955f6b7dcf59472edf68f25cf8281
claims:
  - says: The first screen offers the demo, recording on the phone, intervals.icu, a Garmin key, starting without an account and, on a phone with one, the health store, and under "Other ways in" a restore, connecting both, importing from a computer, signing up and an API key.
    proof: src/features/auth/screens/LoginScreen.tsx
  - says: Setting up both signs in with intervals.icu first and then opens a sheet for the Garmin key, which can be skipped, and the key is added beside the intervals.icu sign-in.
    proof: src/features/auth/components/GarminSetupHost.tsx
  - says: Starting without an account opens a library filled from files, and wipes nothing already on the phone.
    proof: src/shared/app/AuthStore.ts#enterFilesMode
  - says: An API key is checked with intervals.icu before it is kept.
    proof: src/features/auth/hooks/useApiKeyLogin.ts
  - says: Signing in with intervals.icu asks for read access to activities, wellness, the calendar and settings, and asks for write access to activities when the first recording wants to upload.
    proof: src/features/auth/constants.ts
  - says: Signing in to an account over a library with the same identity adopts it, and signing out keeps the library on the phone.
    proof: src/features/auth/lib/accountChange.ts
  - says: Import takes FIT, GPX and TCX files, each also gzipped, and skips files already in the library.
    proof: modules/veloqrs/rust/veloq-import/src/walk.rs
  - says: Inside a folder or an archive, import opens zip, 7z and tar archives and gzip, bzip2, xz and Zstandard files, nested in each other, and knows each by its first bytes when its name is wrong.
    proof: modules/veloqrs/rust/veloq-import/src/walk.rs#READABLE
  - says: One pick takes files and archives together, and the picker, a file shared or opened into the app, and Connect all offer what the import reads from the same table.
    proof: src/shared/native/readable.ts
---

A primeira tela abre com **{{label login.tryDemo}}**, uma biblioteca de exemplo que não guarda nada, e depois oferece várias portas. Todas levam ao mesmo lugar, uma biblioteca no seu celular, e a diferença está no que a mantém abastecida. Você pode adicionar mais fontes depois, então a primeira escolha não é um casamento.

## As formas de começar

**{{label login.startRecord}}** abre uma biblioteca vazia na tela de gravação. Não exige conta e guarda cada gravação no celular.

**{{label login.loginWithIntervals}}** é a que traz mais coisas. As atividades novas chegam sozinhas, junto com seus dados de bem-estar, o calendário planejado e os números do próprio intervals.icu. O Veloq pede acesso de leitura às suas atividades, bem-estar, calendário e ajustes, e só pede acesso de escrita quando a primeira gravação quiser enviar. A troca do código passa por `auth.veloq.fit`, um relay pequeno que guarda o segredo do app e nenhum dado seu. Precisa de rede. Ainda sem conta? **{{label login.createAccount}}** abre a página de cadastro do intervals.icu.

**{{label login.startWithoutAccount}}** é a que não exige cadastro nenhum. Ela abre uma biblioteca vazia e leva você à importação de arquivos, para trazer o que você já tem. Tudo funciona no seu celular a partir daí: seções, rotas, condicionamento, backups e gravação. O que você deixa de ter é a chegada automática de atividades novas, já que nada abastece a biblioteca.

**{{label login.startGarmin}}** abre uma folha que leva à página de chaves da Garmin e depois recebe a chave que você colar. Não precisa de conta no intervals.icu: a Garmin envia suas atividades e seu bem-estar, e o Veloq procura as novas quando o app abre.

Sob cada botão, a tela lista o que aquela forma traz e quando avisa, para você escolher com as vantagens e desvantagens à vista. O Veloq não tem conta própria: você pode adicionar ou remover qualquer fonte depois, e a biblioteca fica.

A opção com o repositório de saúde aparece em celulares que têm um. Ela abre a biblioteca e depois pede acesso a esse repositório.

## Garmin e intervals.icu juntos

**{{label login.startBoth}}** entra com o intervals.icu e depois abre a folha da chave Garmin. A chave é adicionada ao lado do login do intervals.icu e nunca o substitui, então os alertas push e o calendário do intervals.icu continuam ligados. **{{label login.garminSheetSkip}}** deixa a Garmin para depois, e o conector Garmin em Fontes a adiciona quando você quiser.

| Dados | intervals.icu | Chave Garmin | Ambos |
| --- | --- | --- | --- |
| Atividades | {{label login.compareKindActivities}} | {{label login.compareKindActivities}} | {{label login.compareKindActivities}} |
| Bem-estar | {{label login.compareKindWellness}} | {{label login.compareKindWellness}} | {{label login.compareKindWellness}} |
| Calendário | {{label login.compareKindCalendar}} | nenhum | {{label login.compareKindCalendar}} |
| Alertas | {{label login.compareNotifyPush}} | {{label login.compareNotifyOnOpen}} | {{label login.compareNotifyPush}} |

## Trazendo arquivos

Começar sem conta leva a **{{label importCollection.title}}**, que também dá para abrir pelos Ajustes, em **{{label settings.groupKeeps}}**.

{{walk settings-import}}

Ela aceita arquivos FIT, GPX e TCX, cada um também compactado em gzip, e arquivos compactados com eles, tudo numa só seleção, ou uma pasta inteira. Dentro de uma pasta ou de um arquivo compactado, ela abre arquivos zip, 7z e tar e arquivos gzip, bzip2, xz e Zstandard, mesmo um dentro do outro, e vai pelo conteúdo do arquivo quando o nome engana. Arquivos que já estão na biblioteca são ignorados. O Veloq também lê exportações de contas inteiras. Um arquivo compartilhado com o Veloq ou aberto nele a partir de outro app segue o mesmo caminho, seja qual for o formato compactado em que vier.

## De um computador

**{{label login.importFromComputer}}**, em **{{label login.otherWays}}**, também começa sem conta, mas abre **{{label remoteLink.title}}**: um jeito de vincular o navegador de um computador ao celular e enviar atividades. A página sobre isso está em [Connect](../../connect/).

{{walk settings-linked-devices}}

## Outras formas de entrar

Em **{{label login.otherWays}}** ficam a restauração e a chave, ao lado de **{{label login.startBoth}}**, da importação por computador e de **{{label login.createAccount}}**:

{{walk sign-in-other-ways}}

- **{{label backup.restoreFromBackup}}** traz de volta uma biblioteca a partir de um backup do Veloq. Veja [backup e privacidade](../../data/).
- **{{label login.useApiKey}}** entra no intervals.icu com uma chave que você copia das configurações de desenvolvedor dele. O Veloq confere a chave com o intervals.icu antes de guardá-la. É o caminho quando o OAuth não funciona, com um custo: sem notificações push.

Um celular sem repositório de saúde não tem início por ele. Adicione o Health Connect ou o Apple Saúde depois, em **{{label settings.account}}**.

## Já tem uma biblioteca?

Sair da conta mantém sua biblioteca no celular, e entrar de novo com a mesma conta a retoma de onde estava.
