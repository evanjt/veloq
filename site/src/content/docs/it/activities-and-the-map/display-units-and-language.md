---
title: Display, unità e lingua
description: Tema chiaro e scuro, metrico e imperiale, come viene mostrata la forma, il tuo sport principale e le lingue che parla Veloq.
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

**{{label settings.display}}** è la prima riga sotto Appearance in Settings.

{{walk settings-display}}

## Tema

**System**, **Light** o **Dark**. System segue il telefono.

## Unità

**{{label settings.units}}**: Auto, Metric o Imperial. Auto segue l'impostazione delle unità su intervals.icu, se ne hai una. Altrimenti segue il telefono e, dove il telefono non lo dice, la regione: Stati Uniti, Liberia e Myanmar sono imperiali.

## Forma

**{{label settings.formDisplay}}** sceglie come si scrive la forma: Auto, come numero assoluto o come percentuale. La forma arriva da intervals.icu, quindi la riga compare solo quando una fonte collegata fornisce la condizione fisica. Una libreria senza nessuna fonte del genere non la mostra.

## Sport principale

**{{label settings.primarySport}}**: ciclismo, corsa o nuoto. Lo sport che Veloq considera il tuo.

## Lingua

**{{label settings.language}}** elenca danese, tedesco (Germania e Svizzera), inglese (Australia, Regno Unito e Stati Uniti), spagnolo (Spagna e America Latina), francese, italiano, giapponese, olandese, polacco, portoghese (Portogallo e Brasile) e cinese semplificato, più **System**, che segue il telefono. In tutto sono diciassette, contando ogni versione regionale. L'inglese australiano e il tedesco svizzero sono scritti con una voce locale, di proposito.

## Leggere a modo tuo

Il testo segue la dimensione che hai impostato sul telefono. Le griglie di numeri, le etichette dei grafici e la barra delle schede smettono di ingrandirsi a 1,3 volte, così restano leggibili e al loro posto. Oltre, le griglie perdono una colonna e da due volte in su passano a una sola. I pulsanti misurano almeno 44 punti su iPhone e 48 su Android. Riduci movimento viene rispettato, mappe comprese. <!-- figure: the tap target sizes in theme/spacing.ts and the 1.3 and 2 times steps in DenseText and useLargeText -->

I grafici descrivono i loro punti a uno screen reader, e **Show data** mostra qualsiasi grafico come tabella. I punti raggruppati sulla mappa vengono annunciati con il loro conteggio.

Su un tablet o su un telefono pieghevole aperto, le pagine con la mappa mettono il pannello accanto alla mappa, e su iOS quelle finestre ruotano con il dispositivo. I telefoni restano in verticale, tranne un grafico portato a schermo intero.
