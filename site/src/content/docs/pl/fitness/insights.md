---
title: "Karta Analizy"
description: "Czym są karty w Analizach, dlaczego akurat te, a nie inne, i co zrobić, gdy jedna cię zaskoczy."
sidebar:
  order: 8
translatedFrom: bb29320ce4a9f231a0fcaa0c52ca3583d56fb853
claims:
  - says: Insights are chosen by rules in the app from your own library, with no model and no server.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/insights/rank.rs#rank
  - says: The Insights tab has an About insights button whose text changes with the sub-tab.
    proof: src/features/insights/lib/aboutCopy.ts
  - says: The total and the number per kind of card are capped.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/insights/rank.rs#MAX_TOTAL
  - says: A card for a fitness milestone compares the latest estimated FTP with a reading 30 to 112 days earlier, is dated by the day the reading cleared its threshold, and leaves after 28 days.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/derivations/pooled/trends.rs#INSIGHT_STEP_LIFE_DAYS
  - says: A route record needs three attempts.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/records.rs#MIN_ROUTE_RECORD_ATTEMPTS
  - says: Given enough readings, a heart rate variability card is always shown, including when the week shows no clear change.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness.rs#HRV_WORTHWHILE_SPREADS
  - says: Heart rate at a matched pace compares your most recent activities on a section with the ones before them, and needs a number of activities before it gives a direction.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/derivations.rs#EFFICIENCY_COMPARISON_MIN
  - says: The sheet for a section card shows its ranking terms.
    proof: src/features/insights/lib/aboutCopy.ts
---

**{{label insights.title}}** to krótka lista rzeczy wartych uwagi o twoim treningu w tym tygodniu. To nie jest kanał. Kart jest mało, a każda mówi, co zobaczyła, i pokazuje swoje rachunki.

{{walk tab-insights}}

Wszystko na niej jest liczone według stałych reguł na twoim własnym telefonie. Nie ma modelu, który by cię zgadywał, ani serwera, który by patrzył. Reguła albo się odpala, albo nie.

## Na górze

Czoło listy pokazuje twój zaplanowany trening na dziś albo na jutro, gdy dziś nie ma żadnego, oraz twoje własne linie planu na dzień. Pod treningiem liczy też rekordy odcinków, które ustanowiłeś w tym tygodniu. Twoja forma i jej strefa są na stronie Kondycja i w Kanale. Mała odznaka **{{label insights.beta}}** w rogu nadal jest na karcie, bo karty są wciąż dostrajane.

## Karty

Zobaczysz niektóre z tych, zależnie od tego, co zrobiłeś:

- **Rekord odcinka:** nowy najlepszy wynik na odcinku, który przejechałeś albo przebiegłeś co najmniej trzy razy. Wiersz mówi, z ilu wysiłków jest najszybszy, i nazywa miesiąc i rok wyniku, który pobił, gdy został ustanowiony ponad rok temu. Rekord trasy też potrzebuje trzech prób.
- **Tętno przy dopasowanym tempie:** na odcinku, który robisz często, czy twoje tętno przy tym samym wysiłku się przesunęło, na podstawie kilku ostatnich aktywności tam wobec tych przed nimi. Karta mówi, które aktywności porównała. Potrzebuje porządnej serii aktywności, zanim powie, w którą stronę, a milczy, gdy zmiana jest mała.
- **Kondycja wzrosła od twojego rekordu:** rekord ustanowiony jakiś czas temu, w dniu, w którym byłeś mniej sprawny niż dziś.
- **Kamień milowy kondycji:** twoje szacowane FTP albo prędkość krytyczna przesunęły się na tyle, żeby o tym wspomnieć, wobec odczytu sprzed 30 do 112 dni. Karta jest datowana dniem, w którym odczyt przekroczył próg, i znika po 28 dniach.
- **HRV:** jak ten tydzień wypada na tle zeszłego. Gdy w tygodniu jest dość odczytów, ta karta zawsze daje odpowiedź, a „brak wyraźnej zmiany” jest uczciwą.
- **Ten tydzień na tle zeszłego:** gdy różnica jest na tyle duża, żeby miała znaczenie.
- **Trend odcinka albo karta trasy:** jesteś coraz szybszy albo wolniejszy na odcinku, do którego wracasz.
- **Odcinek się zmienił:** w ciągu ostatnich dwóch tygodni detektor przeciął na nowo, podzielił, połączył, rozwiązał albo zastąpił jeden z twoich odcinków, albo trasa została scalona lub rozwiązana. Karta mówi, co się przesunęło i, gdy wie, dlaczego, i otwiera ten wpis w historii. Drobne przecięcia i pierwsze wykrycia zostają poza nią.
- **Równowaga siłowa i progresja siłowa:** zobacz [Siła i mapa mięśni](../strength-and-the-muscle-map/).

## Dlaczego akurat te

Nie każda karta, która się odpala, jest pokazywana. Każda jest punktowana za to, jak jest świeża, ile wysiłków za nią stoi, czy nazywa liczbę, miejsce i datę oraz czy porównuje cię z tobą samym. Wygrywa kilka najlepszych i żaden rodzaj nie zapełnia listy. Dzień, w którym nie ma nic do powiedzenia, pokazuje mało kart. To celowe.

Stuknij kartę, żeby zobaczyć liczbę, jej historię i dane, które ją wspierają. **{{label insights.howCalculated}}** pokazuje metodę, a karta odcinka pokazuje też swoje warunki rankingu, takie jak **{{label insights.ranking.recency.label}}** i **{{label insights.ranking.improvement.label}}**. **{{label insights.aboutTitle}}** w nagłówku wyjaśnia kartę, na której jesteś.

## Cztery podkarty

**{{label insights.title}}** dzieli kartę z **{{label insights.strength}}** (gdy twoja biblioteka ma trening siłowy), **{{label trainingScreen.routes}}** i **{{label trainingScreen.sections}}** (gdy dopasowywanie tras jest włączone).

[Jak wybierane są wnioski](../advanced/how-insights-are-chosen/) podaje punktację.
