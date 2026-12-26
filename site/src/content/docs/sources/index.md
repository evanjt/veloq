---
title: Sources
description: Where your activities and daily figures come from, and what Veloq does when two sources hold the same thing.
sidebar:
  order: 2
claims:
  - says: A library is filled from intervals.icu, a Garmin key, imported files, activities recorded on the phone, Health Connect and Apple Health, and removing a source keeps what it brought.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/library/sources.rs
---

Veloq holds your library on the phone. What fills it is a **source**: an intervals.icu account, a Garmin key, activity files you import, activities you record on the phone, a watch on a cable, or the health store of the phone itself. You can have several at once.

Your sources are listed on your account page under **{{label sources.title}}**, and **{{label feed.emptyLibrary.addSource}}** there adds another. Choosing a source opens its own page.

{{gallery sources-screen held}}

## Each source

- [Files and whole exports](files-and-whole-exports/)
- [intervals.icu](intervals-icu/)
- [Garmin](garmin/)
- [A Garmin watch on a cable](garmin-watch-cable/)
- [Apple Health](apple-health/)
- [Health Connect](health-connect/)
- [Removing a source](removing-a-source/)

## The detail

For when you want to know which figure wins, and how each source brings its data in.

- [Which figure wins](advanced/which-figure-wins/), with the order the wellness sources come in
- [How sync works](advanced/how-sync-works/)
- [What works without intervals.icu](advanced/without-intervals-icu/)
