---
title: Um tour pelo Connect
description: A estrutura da página Connect, as páginas dentro dela, o que ela faz que o celular não faz e o que só existe no celular.
sidebar:
  order: 3
translatedFrom: e7b334b6e7a66e6e94c3c5b063193a0b09a239fe
claims:
  - says: The sidebar groups the pages as Training, Analysis and Strength, with Library and Settings at the foot.
    proof: web/connect/pages.ts
  - says: Every page, filter and selection has its own address, so Back, bookmarks and copied links work.
    proof: web/connect/router.ts
  - says: Saved views are kept on the phone, so every linked browser sees them.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/saved_views.rs
  - says: The page keeps a copy that anyone who can use that browser can read, and draws pages it already holds without the phone, dated as of the last sync.
    proof: web/connect/copy.ts
  - says: Every edit offers undo in a toast.
    proof: web/connect/ui/Toast.tsx
  - says: Maps, Summary card, Notifications and Backup show on the computer and do not change there.
    proof: web/connect/settings.ts
  - says: Each chart can be viewed as a table, saved as a CSV or saved as an image.
    proof: web/connect/charts/ChartToolbar.tsx
---

O Connect é o Veloq numa tela larga, lendo a biblioteca que está no seu celular. Esta página é um mapa dele. [Vincular um computador](../linking-a-computer/) vem primeiro, se você ainda não fez isso.

{{walk connect-frame}}

## A estrutura

À esquerda fica a barra lateral, em grupos. **Treino** reúne Atividades, Calendário, Mapa, Rotas e Seções. **Análise** reúne Fitness, Volume, Curvas, Zonas, Períodos, Explorar e Insights. **Força** reúne Força, Exercícios e Treinos. Biblioteca e Ajustes ficam no pé, e uma sessão Ao vivo só aparece na barra de cima enquanto o celular estiver gravando uma.

No alto ficam a busca, o indicador de conexão e um menu da conta com idioma, tema, tamanho do texto, a chave da cópia e uma para desligar os atalhos de uma tecla só. Aperte `Ctrl K` (`⌘ K` no Mac) para a paleta de comandos, e `?` para ver as teclas. Cada página também tem uma tecla curta, listada em [atalhos de teclado](../advanced/keyboard-shortcuts/).

Cada página, filtro e seleção fica no endereço, então o botão Voltar funciona, um favorito leva você à mesma tabela filtrada e um link copiado abre a mesma visualização em outro navegador vinculado.

## O que uma tela larga acrescenta

- **Atividades** é uma tabela única com tudo, com filtros por esporte, distância, tempo e mais, colunas que você escolhe e redimensiona, totais e agrupamento por etiqueta. Selecione linhas para comparar, etiquetar, esconder do heatmap ou exportar.
- **Comparar** coloca duas ou mais atividades, seções ou exercícios sobre o mesmo conjunto de eixos.
- **Fitness, Volume, Curvas, Zonas e Períodos** aceitam um intervalo de datas e desenham maior do que um celular consegue. Períodos coloca dois intervalos lado a lado.
- **Explorar** coloca qualquer número contra qualquer outro e ajusta uma reta. [As páginas de análise](../advanced/the-analysis-pages/) explicam como.
- **Seções** e **Rotas** têm as listas e a edição. A página de uma seção guarda o seu histórico na aba {{label connectPage.sections.history}}, e a página de uma rota termina com o dela, uma página por vez. Uma seção que já não existe ainda mostra o seu histórico, e o link de mudança de uma atividade o abre naquela entrada. O [laboratório de detecção](../advanced/the-detection-lab/) testa ajustes de seções num mapa antes de você mantê-los.
- **Treinos** monta um treino de força salvo usando o teclado.

As visualizações que você salva ficam no celular, então todo navegador vinculado as vê.

## Gráficos e tabelas como arquivos

Cada gráfico tem um menu para vê-lo como tabela, salvar o CSV ou salvar uma imagem. A tabela salva as colunas que você está vendo.

## Tarefas em segundo plano

A Biblioteca lista cada tarefa que o celular executa, sob o seu grupo. Cada linha mostra o estado da tarefa, o que ela espera e a última execução. Um computador vinculado com o direito de edição também recebe os botões que o celular oferece para aquela tarefa, como Pausar e Executar agora. Cancelar um backup ou uma execução de seções pergunta antes, como o celular faz. Um computador vinculado só para leitura vê a lista e nenhum botão.

## Mudando as coisas

As edições feitas aqui são feitas no celular. Quando uma mudança pode ser desfeita, o aviso dela oferece desfazer, e `Ctrl Z` desfaz a mais recente. Uma mudança precisa do celular: se o Veloq não estiver aberto e na frente, a página avisa e espera. Ler funciona sem ele.

## O que fica só no celular

Alguns ajustes são lidos aqui e alterados no celular: mapas, o cartão de resumo e as notificações, e a página de backup só informa. Sensores, gravação, sua conta, backup e restauração e limpar o cache são só do celular. Não há como apagar uma única atividade, nem aqui nem no celular fora de um painel de depuração. Esconder do heatmap, deixar de fora de uma rota e apagar a biblioteca inteira são as opções que existem.

## Trabalhando sem o celular

Com a cópia ligada, as páginas que ela já guarda abrem sem o celular e mostram **Em** com a hora. Uma página que ela não tem avisa que precisa do seu celular. [Vincular um computador](../linking-a-computer/) explica como desligar a cópia.
