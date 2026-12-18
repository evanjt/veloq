---
title: Voice
description: How the docs are written. Read this before you edit a page.
claims: []
---

The docs have two voices. Which one a sentence gets depends on what it is about.

## Purpose and behaviour: cheeky and informal

When a page says what something is for, or what the app does, it talks like a person. It is cheeky without going wild, and it is for anyone, so no sentence needs a degree to read it.

| Before | After |
|---|---|
| A section is a repeatedly traversed segment of a recorded track. | A section is a piece of road you keep riding. |
| The user may initiate a merge of two sections. | Two sections that are really one road can be joined. |
| Duplicate detection is non-deterministic under noisy conditions. | GPS wanders. Sometimes Veloq wanders with it. |

## Science: dry and direct

When a page gives a formula, a threshold, a unit, a privacy statement or a statement about losing data, it is dry. No joke sits in any of them. The reader may act on the number.

| Before | After |
|---|---|
| Rides need to be roughly the same length, give or take. | The two lengths differ by no more than 25 percent of the longer one. |
| Your data stays put, promise. | Your library is stored on this device. It is not sent to a server. |
| Veloq may eat your times if you trim too hard. | A trim must keep at least five points of the line, or it is refused. |

## Rules for both

- Short sentences. One idea in each.
- Australian spelling: metres, colour, analyse.
- No em dashes. Use a full stop, a comma or a colon.
- A figure comes from the code through a fact token, and an app label from the app through a label token. Both are double braces round the word `fact` or `label` and its key. Neither is typed by hand.
- Every sentence that states something the code does is listed in the page's `claims`, with the file or symbol that proves it.
- A page does not compare Veloq with another product.
