---
title: Linha de comando e scripts
description: O comando veloq, o painel no terminal, o servidor para agentes, o pacote Python e a API do link, e os detalhes por baixo.
sidebar:
  order: 7
translatedFrom: e3de702ccbe93e041894c0beb3abea0d9d902106
claims:
  - says: The veloq command, the Python package and the Connect page all ask the phone over the same encrypted link, and no method deletes an activity.
    proof: web/connect/methods.json
  - says: The veloq command and the Python package are built in the tree but not yet published to a package index.
    proof: web/connect/linkPublished.json
---

O comando `veloq` e o pacote Python alcançam a biblioteca no seu celular do mesmo jeito que a página Connect: por um único canal criptografado entre os dois dispositivos, sem conta e sem cópia num servidor do Veloq. Este tópico traz os detalhes por baixo deles.

Nenhum dos dois está publicado num índice de pacotes ainda, então estas páginas não trazem linha de instalação. Ambos são compilados a partir do código-fonte do Veloq.

## Os detalhes

- [O comando veloq](advanced/the-veloq-command/)
- [O painel no terminal](advanced/the-terminal-dashboard/)
- [Dando a um agente a sua biblioteca](advanced/giving-an-agent-your-library/)
- [Scripts em Python e em shell](advanced/scripts-in-python-and-a-shell/)
- [A API do link](advanced/the-link-api/)
