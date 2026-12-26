---
title: Recursos experimentais
description: Os seis recursos inacabados atrás de uma chave, o que cada um acrescenta e a que você se compromete ao ligar um.
sidebar:
  order: 5
translatedFrom: 01bbb700dc768af28b0806d43d7130813b44f52c
claims:
  - says: There are six experimental features, each off until turned on, and no switch turns them all on.
    proof: src/features/settings/lib/experimentalFeatures.ts#EXPERIMENTAL_FEATURES
  - says: A surface that belongs to a feature shows only while that feature is explicitly on.
    proof: src/features/settings/lib/experimental.ts#isExperimentalOn
  - says: The experimental page sits in the Developer group of Settings.
    proof: src/features/settings/components/DeveloperSection.tsx#DeveloperSection
  - says: Section correlations is a card on section pages, and its list chip needs a source that serves wellness.
    proof: src/features/routes/hooks/useWellnessLinksShown.ts#useWellnessLinksShown
  - says: Check Garmin in the background is a switch of its own, and the background check reads it.
    proof: modules/veloqrs/rust/veloqrs/src/push/garmin_check.rs#EXPERIMENTAL_FEATURE
  - says: The same switch lets Veloq send a Garmin watch the sections it is owed while Veloq is closed, and only to a watch that has taken sections before.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/watch_sections.rs#owed_watches
  - says: Climbing bests is a section of the best efforts screen.
    proof: src/features/fitness/screens/BestEffortsScreen.tsx#ClimbingSection
  - says: Update activities from Garmin gates the swap, the stub update, the automatic swap and the upload of originals that change intervals.icu's copy.
    proof: src/features/settings/lib/experimental.ts#garminAccountShown
  - says: Read a watch over USB reads activities from a Garmin watch on a cable, on Android only, and never writes to the watch.
    proof: src/features/settings/components/WatchImportPage.tsx
  - says: Grade adjusted draws both directions of a running section or route on one plot.
    proof: src/features/routes/components/section/PerformanceChartPanel.tsx
---
Seis recursos do Veloq são prévias. Eles ficam desligados, ficam escondidos enquanto estão desligados, e cada um é ligado pela sua própria chave. Esta página é o único lugar onde eles são descritos. As outras páginas os deixam de fora e apontam para cá.

Abra **{{label experimental.title}}** no grupo **{{label about.developer}}**, no fim das Configurações. A linha mostra quantos estão ligados.

A página abre com um aviso: {{label experimental.previewNote}} Cada chave vale só para o seu recurso, e não existe chave geral.

## O que fica atrás de uma chave

### {{label experimental.sectionCorrelations.title}}

{{label experimental.sectionCorrelations.blurb}} Ligar acrescenta às páginas de seção um cartão que põe leituras de bem-estar, como sono ou frequência cardíaca de repouso, ao lado da sua velocidade na seção, e um chip na lista de seções. O chip precisa de uma fonte que forneça bem-estar.

### {{label experimental.garminUpdate.title}}

{{label experimental.garminUpdate.blurb}} Quatro coisas mudam **a sua conta do intervals.icu** e por isso ficam atrás desta chave: trocar uma cópia pelo arquivo da Garmin, atualizar uma atividade esboço, a troca automática e o envio de arquivos originais. A conexão com a Garmin em si, com o login e a busca, não fica atrás dela. Só uma biblioteca de demonstração mantém as telas da Garmin atrás da chave, já que uma demonstração não tem Garmin para conectar. Com a chave ligada, a troca automática aparece como **{{label backgroundJobs.jobTitle.garminSwap}}** nas tarefas em segundo plano, com Pausar, Retomar e Executar agora.

A mesma chave mantém as seções do seu relógio em dia enquanto o Veloq está fechado. Bata um recorde numa corrida de terça, nunca abra o Veloq, e assim que a corrida é guardada o celular manda à tela do Veloq na sua Garmin o novo recorde a perseguir. Isso só alcança um relógio que já recebeu seções da tela do Veloq, não publica nenhuma notificação e, com o relógio fora de alcance, tenta de novo depois.

### {{label experimental.garminBackgroundCheck.title}}

{{label experimental.garminBackgroundCheck.blurb}} Ele fica desligado até você ligar, e sem chave da Garmin a verificação avisa isso e não pede nada à Garmin.

### {{label experimental.climbingBests.title}}

{{label experimental.climbingBests.blurb}} Ele acrescenta uma seção de subidas à tela de melhores esforços, para os esportes que sobem.

### {{label experimental.gradeAdjusted.title}} ({{label experimental.beta}})

{{label experimental.gradeAdjusted.blurb}} Os gráficos de uma seção ou rota de corrida ganham uma visão que põe as duas direções no mesmo gráfico, como ritmo equivalente no plano.

### {{label experimental.usbWatch.title}}

{{label experimental.usbWatch.blurb}} Ligue um relógio Garmin e a tela do relógio lista as atividades que faltam na sua biblioteca, prontas para ler. Ele tem uma página própria: [Um relógio Garmin no cabo](../../../sources/garmin-watch-cable/).

## A que você se compromete ao ligar um

O aviso da página diz que, ao ligar um, você aceita que os dados dele podem ser apagados numa atualização futura, porque são prévias. Cada linha tem um link, {{label experimental.open}}, para onde o recurso aparece. Para correlações de seção e ritmo ajustado pela inclinação, é uma seção de exemplo da sua biblioteca, e a linha avisa quando nada na sua biblioteca mostra o recurso ainda. Para os outros, é a tela da Garmin, que os dois recursos da Garmin abrem, e a tela de melhores esforços. O recurso do relógio não tem link, porque a tela dele só aparece com um relógio no cabo.

## Modo de depuração

O modo de depuração não é um recurso experimental. Ele acrescenta um painel de desenvolvedor e diagnósticos nas páginas de atividade, seção e rota, e é liberado tocando na linha da versão, bem no fim das Configurações. [A referência das Configurações](../settings-reference/) explica como.
