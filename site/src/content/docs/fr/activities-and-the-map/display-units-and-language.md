---
title: Affichage, unités et langue
description: Clair et sombre, métrique et impérial, comment la forme est affichée, ton sport principal, et les langues que parle Veloq.
sidebar:
  order: 9
translatedFrom: be3a3ce3c6ea82b91d30db16b1d636d511f0a44c
claims:
  - says: Appearance is System, Light or Dark.
    proof: src/features/settings/components/DisplaySettings.tsx
  - says: Units are Auto, Metric or Imperial, and Auto follows intervals.icu's setting when there is one and the phone's otherwise.
    proof: src/shared/app/UnitPreferenceStore.ts
  - says: Form can be shown as Auto, Absolute or Percent, and its row is drawn only when a connected source brings fitness.
    proof: src/features/settings/components/DisplaySettings.tsx
  - says: The primary sport is Cycling, Running or Swimming.
    proof: src/features/settings/components/DisplaySettings.tsx
  - says: Text follows the phone's size, grids and chart labels stop growing at 1.3 times, and from 2 times grids go to one column.
    proof: src/shared/ui/useLargeText.ts
  - says: Veloq is in seventeen locales, with System following the phone.
    proof: src/i18n/types.ts
---

**{{label settings.display}}** est la première ligne sous Appearance dans Réglages.

{{walk settings-display}}

## Thème

**System**, **Light** ou **Dark**. System suit le téléphone.

## Unités

**{{label settings.units}}** : Auto, Metric ou Imperial. Auto suit le réglage d'unités d'intervals.icu quand tu en as un. Sinon il suit le téléphone, et quand le téléphone ne dit rien, la région : les États-Unis, le Liberia et le Myanmar sont en impérial.

## Forme

**{{label settings.formDisplay}}** choisit comment la forme s'écrit : Auto, en nombre absolu, ou en pourcentage. La forme vient d'intervals.icu, donc la ligne n'apparaît que si une source connectée fournit la condition physique. Sans une telle source, la bibliothèque ne l'affiche pas.

## Sport principal

**{{label settings.primarySport}}** : vélo, course à pied ou natation. Le sport que Veloq considère comme le tien.

## Langue

**{{label settings.language}}** liste le danois, l'allemand (Allemagne et Suisse), l'anglais (Australie, Royaume-Uni et États-Unis), l'espagnol (Espagne et Amérique latine), le français, l'italien, le japonais, le néerlandais, le polonais, le portugais (Portugal et Brésil) et le chinois simplifié, ainsi que **System**, qui suit le téléphone. Cela fait dix-sept en tout, en comptant chaque version régionale. L'anglais australien et l'allemand suisse sont écrits dans une voix locale, exprès.

## Lire à ta façon

Le texte suit la taille que tu règles sur le téléphone. Les grilles de chiffres, les étiquettes de graphique et la barre d'onglets cessent de grossir à 1,3 fois pour rester lisibles et à leur place. Au-delà, les grilles perdent une colonne, et à partir de deux fois la taille elles passent à une seule. Les boutons font au moins 44 points sur un iPhone et 48 sur Android. Le mouvement réduit est respecté, cartes comprises. <!-- figure: the tap target sizes in theme/spacing.ts and the 1.3 and 2 times steps in DenseText and useLargeText -->

Les graphiques énoncent leurs points à un lecteur d'écran, et **Show data** donne n'importe quel graphique sous forme de tableau. Les points de groupe sur la carte sont annoncés avec leur nombre.

Sur une tablette ou un téléphone déplié, les pages de carte placent la feuille à côté de la carte, et sur iOS ces fenêtres tournent avec l'appareil. Les téléphones restent à la verticale, sauf un graphique pris en plein écran.
