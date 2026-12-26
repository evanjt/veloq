---
title: A demo
description: Uma biblioteca de exemplo para dar uma olhada antes de entrar em qualquer conta, e como sair dela.
sidebar:
  order: 3
translatedFrom: 14ad99d269392653f74c420578ae50c2167b2ff9
claims:
  - says: The demo is seeded from sample activities bundled in the app, with no credential and no network to a provider.
    proof: src/shared/app/seedDemoEngine.ts
  - says: Nothing from the demo is kept, and leaving it returns you to the sign-in screen.
    proof: src/features/settings/components/DemoLeaveSection.tsx
  - says: The demo never uploads.
    proof: src/shared/app/source/writeBack.ts
  - says: The demo sends no notifications.
    proof: src/shared/app/source/sessionNotify.ts
  - says: Starting the demo over a library that holds real activities asks first, because it deletes that library.
    proof: src/features/auth/lib/accountChange.ts
---

Ainda não quer entregar um login, nem um monte de arquivos? **{{label login.tryDemo}}** abre uma biblioteca de atividades de exemplo, com mapas, gráficos, números de condicionamento e um calendário planejado já preenchidos, para as telas terem o que mostrar.

As atividades são dados de exemplo embutidos no app, não vêm de conta nenhuma. Elas são datadas em relação a hoje, então o feed parece recente sempre que você abre.

## O que a demo é, e o que não é

É uma forma de conhecer o app. Não usa conta e não fala com nenhum provedor. Nunca envia nada e não manda notificações. Nada dela é guardado: fechar o app a encerra.

Não é um ambiente de testes para os seus dados. Se você já tem uma biblioteca com atividades reais no celular, iniciar a demo pergunta antes, porque ela substitui essa biblioteca. Diga que não, e nada muda.

Enquanto ela roda, um banner **{{label demo.banner}}** a identifica, com um botão **{{label settings.leaveDemo}}** para quando você estiver pronto.

## Como sair

Abra **{{label settings.account}}**, a primeira linha da aba de Ajustes. O último cartão dessa página é **{{label settings.leaveDemo}}**. Ele pergunta uma vez e leva você de volta à tela de entrada.

{{walk settings-account-leave-demo}}

Dali, [qualquer forma de entrar](../ways-in/) serve. Entrar numa conta por cima da demo apaga as atividades de exemplo sem alarde.
