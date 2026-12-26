---
title: A tela de Configurações, linha por linha
description: Onde fica cada ajuste na aba Configurações, quais linhas só aparecem às vezes e quais são as opções em Exibição, Mapas e Armazenamento.
sidebar:
  order: 3
translatedFrom: 25c1ca6b7e04871e728c1b0287f81305fd1a1a02
claims:
  - says: The Settings tab is an account row, then the groups Appearance, Data and recording, Library and backup, Support, About and Developer, then the version line.
    proof: src/features/settings/screens/SettingsTabScreen.tsx#SettingsScreenContent
  - says: The Training plan page holds the plan reminder and, with an intervals.icu account, the Keep my plan in step switch.
    proof: src/features/settings/components/PlanSettingsPage.tsx
  - says: The Activity history row shows only while an intervals.icu source is connected.
    proof: src/shared/app/historyRange.ts#useHistoryRangeOffered
  - says: Display holds appearance, units, form, primary sport and language.
    proof: src/features/settings/components/DisplaySettings.tsx
  - says: 3D terrain is Off, Smart or Always, and Smart draws 3D when the lowest and highest points of a route are far enough apart.
    proof: src/features/maps/lib/cameraAngle.ts
  - says: The map tile limit is chosen from a short list and has a default.
    proof: src/features/maps/lib/tileCacheBudget.ts#TILE_CACHE_BUDGET_CHOICES_MB
  - says: The Developer group holds Experimental features and one crash log row, which opens the log and shares it from there, and the Debug mode switch and the dashboard appear once the version line is tapped enough times.
    proof: src/features/settings/components/DeveloperSection.tsx#useVersionUnlockTap
  - says: A pending backup shows on the Backup and restore row as paused until the recovery key is saved.
    proof: src/features/settings/screens/SettingsTabScreen.tsx#lastBackupText
---
Esta é a aba Configurações como ela é montada, grupo por grupo. Uma linha marcada como "às vezes" fica escondida até que o que ela precisa esteja presente.

## A aba, de cima para baixo

No topo, a linha **{{label settings.account}}**, que abre a sua conta. Uma linha de offline aparece acima dela quando o celular está sem rede, e um cartão sobre a permissão de gravação aparece quando a gravação precisa de uma. O ícone de dispositivos vinculados fica no canto superior direito da aba.

| Grupo | Linhas |
|---|---|
| {{label settings.groupShows}} | {{label settings.display}}, {{label settings.maps}}, {{label settings.summaryCard}}, e **{{label layout.editScreens}}**, uma linha que lista cada tela que você pode organizar |
| {{label settings.groupCollects}} | {{label settings.activityHistory}} (às vezes), {{label thresholds.title}}, {{label planReminder.pageTitle}}, {{label recording.settings}}, {{label sensors.title}}, {{label notifications.settings.title}} |
| {{label settings.groupKeeps}} | {{label settings.routesAndSections}}, {{label backup.title}}, {{label remoteLink.title}}, {{label importCollection.title}}, {{label settings.storage}} |
| {{label settings.support}} | {{label support.review}}, {{label support.forum}}, e, quando oferecidos, {{label support.tipTitle}} e um link para assinar o intervals.icu |
| {{label settings.groupAbout}} | {{label settings.appTour}}, {{label settings.releaseNotes}}, {{label about.title}} |
| {{label about.developer}} | {{label experimental.title}}, {{label support.viewCrashLog}}, e com o modo de depuração liberado, a chave {{label settings.debugMode}}, e o painel de desenvolvedor quando ela está ligada |

Abaixo dos grupos, a linha da versão. {{fact debug.unlockTaps}} toques nela, cada um dentro de {{fact debug.unlockSeconds}} segundos do anterior, liberam a chave **{{label settings.debugMode}}**. Ligar o modo de depuração acrescenta o painel de desenvolvedor e diagnósticos nas páginas de atividade, seção e rota.

A linha **Backup & restore** traz um aviso no lugar de uma data enquanto os backups estão em pausa à espera da chave de recuperação, e mostra a data do último backup só enquanto o backup automático está ligado.

## {{label settings.display}}

**{{label settings.appearance}}** é Sistema, Claro ou Escuro. **{{label settings.units}}** é Auto, Métrico ou Imperial, onde Auto usa a sua preferência do intervals.icu quando há um conectado, e senão os ajustes regionais do celular. **{{label settings.formDisplay}}** é Auto, Absoluto ou Porcentagem. **{{label settings.primarySport}}** é Ciclismo, Corrida ou Natação. **{{label settings.language}}** lista os idiomas em que o app está traduzido, que são {{fact app.locales.length}} localidades contando as variantes regionais.

## {{label settings.maps}}

**{{label settings.terrain3D}}** é Desligado, Inteligente ou Sempre. Inteligente desenha os cartões do feed e os mapas de atividade em 3D quando os pontos mais baixo e mais alto de uma rota ficam a {{fact maps.smartReliefMetres}} m ou mais um do outro. **{{label settings.defaultStyle}}** escolhe o mapa base, e **{{label settings.smartFallback}}** diz para o que um estilo de satélite inteligente recua onde a imagem é ruim. **{{label settings.customiseByActivity}}** define um estilo de mapa para cada tipo de atividade. O heatmap e a lista de atividades escondidas dele também ficam aqui, e desligar o heatmap apaga os tiles dele.

## {{label settings.storage}}

**{{label settings.tileCacheLimit}}** é um entre {{fact maps.tileBudgetChoicesMb}} MB, e começa em {{fact maps.tileBudgetDefaultMb}}. Um megabyte aqui são um milhão de bytes. **{{label settings.clearMapCaches}}**, mostrado quando há um cache de mapa para limpar, remove tiles de mapa, tiles do heatmap e prévias 3D, e eles voltam conforme você usa os mapas. **{{label settings.clearAllReload}}** limpa atividades, trajetos e correspondência de rotas em cache e baixa tudo de novo, e não está disponível na demonstração. Atividades e fluxos nunca são apagados por idade.

## {{label planReminder.pageTitle}}

A página guarda o lembrete do plano, **{{label planReminder.switch}}**, desligado até você ligá-lo. Ele nomeia as sessões e provas do dia toda manhã, não diz nada num dia vazio, e o celular guarda 14 dias deles, então eles param se você não abrir o Veloq por 14 dias. Com uma conta do intervals.icu, ela também tem um grupo **{{label planExchange.group}}** com **{{label planExchange.switch}}**, desligada até você ligá-la, e sob ela uma linha dizendo quando enviou pela última vez e quantas entradas esperam. Uma linha de relógio diz para quais relógios o intervals.icu envia treinos. O que a chave envia, as duas permissões que ela pede e o que desligá-la faz estão em [trocar planos](../../../sources/exchanging-plans/).

## {{label settings.activityHistory}}

Mostrado só enquanto uma fonte intervals.icu está conectada. A janela começa em {{fact sync.activityDays}} dias. O controle deslizante só vai mais para trás, e mostra mais ou menos quantas atividades isso dá e um mínimo de quanto tempo levam, porque o intervals.icu limita a rapidez com que elas podem ser pedidas.
