---
title: 路线和路段
description: Veloq 如何找出你一再骑过的道路，以及它拿这些做什么。
sidebar:
  order: 1
translatedFrom: bd6185168579224bc0bbe2577f8edaa4b7092c10
claims:
  - says: Routes and sections are found on the phone, from the GPS tracks already in your library.
    proof: modules/veloqrs/rust/tracematch/src/sections/mod.rs
  - says: A route groups whole activities that follow the same path.
    proof: modules/veloqrs/rust/tracematch/src/grouping.rs
---

你总是骑同样的路。Veloq 会注意到。

**路线**是你做过不止一次的整次出行，比如周日环线。**路段**是你出行中反复经过的一段路，比如出城路上的那个坡。路线回答“这次活动比起来怎么样？”，路段回答“我每次上那个坡表现如何？”。

两者都在你的手机上，根据你已有的轨迹计算出来。找到它们不需要把任何东西发到别处。

## 从这里开始

- [五分钟了解](in-five-minutes/)：你会看到什么，该点哪里。
- [读懂一个路段](reading-a-section/)：用时、纪录、趋势。
- [修正一个路段](fixing-a-section/)：重命名、裁剪、合并、关闭。
- [当路段或路线改变时](when-a-section-changes/)：一条线为什么会移动、拆分、合并或消失，以及怎么看懂它。
- [跟随路线](following-a-route/)：骑一条已保存的路线，由手机来计分。

## 详细说明

想了解方法和数字，可以看这里。

- [路段是怎么找出来的](advanced/how-sections-are-found/)
- [路线是怎么匹配的](advanced/how-routes-are-matched/)
- [什么时候一个用时算纪录](advanced/when-a-time-is-a-record/)
- [调校](advanced/tuning/)
- [常量](advanced/constants/)
