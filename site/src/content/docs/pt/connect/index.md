---
title: Connect
description: Um navegador ou um terminal no seu computador lendo e editando a biblioteca do seu celular, e os detalhes por baixo.
sidebar:
  order: 6
translatedFrom: 5960fb1c886d1298699b9102b0cdf7eea537ff0f
claims:
  - says: Connect is not behind an experimental switch, and its row in Settings is always shown.
    proof: src/features/settings/screens/SettingsTabScreen.tsx
  - says: There is no account, no cloud copy and no login on the Connect page; the phone answers over one encrypted channel.
    proof: web/connect/index.html
---

O Connect deixa um computador olhar a sua biblioteca e alterá-la, enquanto a biblioteca continua no seu celular. Não há conta nem cópia num servidor do Veloq: a página, o comando `veloq` e o pacote Python perguntam ao seu celular, por um único canal criptografado entre os dois dispositivos.

A página fica em veloq.fit/connect, e você a vincula escaneando um código com o celular.

## Comece aqui

- [Vincular um computador](linking-a-computer/): escaneie um código, escolha o que o computador pode fazer e desfaça o vínculo depois.
- [Um tour pelo Connect](a-tour-of-connect/): as páginas, o que uma tela larga acrescenta e o que fica só no celular.
- [Importar e exportar num computador](import-and-export-on-a-computer/): solte uma pasta de atividades ou leve a biblioteca embora.
- [Quando o vínculo não se forma](when-the-link-does-not-form/): o que cada mensagem significa.

## Os detalhes

O que as páginas de análise calculam, como o laboratório de detecção testa ajustes, o que atravessa o link, como rodar seu próprio relay e as teclas.

- [As páginas de análise](advanced/the-analysis-pages/)
- [O laboratório de detecção](advanced/the-detection-lab/)
- [O que o link envia](advanced/what-the-link-sends/)
- [Rodando seu próprio relay](advanced/running-your-own-relay/)
- [Atalhos de teclado](advanced/keyboard-shortcuts/)
