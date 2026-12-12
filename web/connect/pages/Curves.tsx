// The Curves page: several windows of one power, pace or heart-rate curve on one chart. The kind,
// the sport, the scope's period and up to five more windows live in the address. One
// `fitness.curveSet` read names them all. The line of each window, the checkpoint table, each
// best marked and each change worded are the phone's answer, placed as it comes. A click on a
// point or a table cell opens the activity behind it in the side panel.

import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import { CurveSet, type SetLine } from "../charts/CurveSet";
import { compareLineColour } from "../charts/colours";
import { DISTANCE_TICKS, DURATION_TICKS } from "../charts/scale";
import {
  KIND_SPORTS,
  addWindow,
  curveSetAsk,
  curveWindows,
  curvesChoices,
  curvesQuery,
  figuresAt,
  kindsOffered,
  lineOf,
  owedOf,
  spanToken,
  windowPresets,
  type Answer,
  type CurveKind,
  type CurveWindow,
  type CurvesChoices,
  type Refusal,
} from "../curves";
import { settledNow } from "../fitness";
import { clock, dayText, groupedNumber } from "../format";
import { Preview } from "../ObjectPreview";
import { periodLabel } from "../period";
import { go } from "../router";
import { Reading } from "../shell/StatePanes";
import {
  Button,
  Chip,
  ChipGroup,
  Menu,
  PageHeader,
  PreviewFrame,
  SegmentedControl,
  Select,
} from "../ui";
import { PeriodPicker } from "../ui/PeriodPicker";
import { useQueries, useRead } from "../useRead";
import type { FfiBestEffort } from "../schema";
import type { PageProps } from "./types";

const distanceText = (metres: number) =>
  metres >= 1000 ? `${metres / 1000} km` : `${metres} m`;

/** The text of a checkpoint figure: watts, beats a minute, or the time taken for a distance. */
function effortText(kind: CurveKind, effort: FfiBestEffort): string {
  if (kind === "pace")
    return effort.time === null ? "" : (clock(effort.time) ?? "");
  if (effort.value === null) return "";
  return `${groupedNumber(Math.round(effort.value))} ${kind === "power" ? "W" : "bpm"}`;
}

export function CurvesPage({ route }: PageProps) {
  const queries = useQueries();
  const offered = kindsOffered((method) => queries.lists(method));
  const choices = curvesChoices(route, offered);
  const now = useMemo(() => settledNow(), []);
  const key = JSON.stringify(choices);
  const windows = useMemo(
    () => curveWindows(choices, now),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [key, now],
  );
  const ask = useMemo(
    () => curveSetAsk(choices, now),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [key, now],
  );
  const read = useRead("fitness.curveSet", ask);
  const [refused, setRefused] = useState<Refusal | null>(null);
  const choose = (next: Partial<CurvesChoices>) => {
    setRefused(null);
    go(curvesQuery(route, { ...choices, ...next }));
  };
  const add = (token: string) => {
    const result = addWindow(choices.extra, token, choices.period);
    setRefused(result.refused);
    if (!result.refused)
      go(curvesQuery(route, { ...choices, extra: result.extra }));
  };
  return (
    <div id="curves" className="curves">
      <Header
        choices={choices}
        kinds={offered}
        choose={choose}
        add={add}
        refused={refused}
        now={now}
      />
      <Reading read={read} subject="connectPage.read.subject.fitness">
        {(answer) => (
          <Body
            answer={answer}
            choices={choices}
            windows={windows}
            remove={(token) =>
              choose({ extra: choices.extra.filter((held) => held !== token) })
            }
          />
        )}
      </Reading>
    </div>
  );
}

function Header(props: {
  choices: CurvesChoices;
  kinds: readonly CurveKind[];
  choose: (next: Partial<CurvesChoices>) => void;
  add: (token: string) => void;
  refused: Refusal | null;
  now: Date;
}) {
  const { t } = useTranslation();
  const { choices, choose } = props;
  const sports = KIND_SPORTS[choices.kind];
  const names: Record<CurveKind, string> = {
    power: t("connectPage.compare.curve.power"),
    pace: t("connectPage.compare.curve.pace"),
    hr: t("connectPage.compare.curve.hr"),
  };
  return (
    <PageHeader
      start={
        <>
          <SegmentedControl<CurveKind>
            hideLabel
            label={t("connectPage.compare.curve.label")}
            value={choices.kind}
            options={props.kinds.map((value) => ({
              value,
              label: names[value],
            }))}
            onChange={(kind) =>
              choose({
                kind,
                sport: KIND_SPORTS[kind][0] ?? "Ride",
                gap: false,
              })
            }
          />
          {sports.length > 1 ? (
            <Select
              id="curves-sport"
              label={t("connectPage.library.sportLabel")}
              value={choices.sport}
              options={sports.map((sport) => ({ value: sport, label: sport }))}
              onChange={(sport) => choose({ sport, gap: false })}
            />
          ) : null}
          {choices.kind === "pace" && choices.sport === "Run" ? (
            <ChipGroup label={t("connectPage.curves.gap")}>
              <Chip
                selected={choices.gap}
                onToggle={() => choose({ gap: !choices.gap })}
              >
                {t("connectPage.curves.gap")}
              </Chip>
            </ChipGroup>
          ) : null}
          <PeriodPicker
            value={choices.period}
            onChange={(period) => choose({ period })}
          />
          <Menu
            label={t("connectPage.curves.add")}
            trigger={t("connectPage.curves.add")}
            items={windowPresets(props.now).map((preset) => ({
              id: preset.token,
              label:
                preset.year === undefined
                  ? t(preset.label)
                  : t(preset.label, { year: preset.year }),
              onSelect: () => props.add(preset.token),
            }))}
          />
          <PeriodPicker
            value={null}
            trigger={t("connectPage.curves.addRange")}
            onChange={(period) =>
              props.add(
                period.kind === "preset"
                  ? period.id
                  : spanToken(period.from, period.to),
              )
            }
          />
          {props.refused ? (
            <span role="status" data-note={`refused-${props.refused}`}>
              {props.refused === "full"
                ? t("connectPage.curves.full", { count: 6 })
                : t("connectPage.curves.duplicate")}
            </span>
          ) : null}
        </>
      }
    />
  );
}

function Body(props: {
  answer: Answer;
  choices: CurvesChoices;
  windows: readonly CurveWindow[];
  remove: (token: string) => void;
}) {
  const { t, i18n } = useTranslation();
  const { answer, choices, windows } = props;
  const kind = choices.kind;
  const [off, setOff] = useState<string[]>([]);
  const [at, setAt] = useState<number | null>(null);
  const [opened, setOpened] = useState<string | null>(null);
  const labelOf = (window: CurveWindow, index: number) =>
    index === 0
      ? periodLabel(window.period, t, i18n.language)
      : window.token === "prior"
        ? t("connectPage.curves.priorNamed", {
            period: periodLabel(window.period, t, i18n.language),
          })
        : window.token === "yoy"
          ? t("connectPage.curves.lastYearNamed", {
              period: periodLabel(window.period, t, i18n.language),
            })
          : window.year !== null
            ? String(window.year)
            : periodLabel(window.period, t, i18n.language);
  const lines: SetLine[] = windows.map((window, index) => ({
    ...lineOf(answer, index, kind),
    key: window.token,
    label: labelOf(window, index),
    colour: compareLineColour(`line-${index}`),
    hidden: off.includes(window.token),
  }));
  const shape =
    kind === "pace"
      ? {
          ticks: DISTANCE_TICKS,
          xFormat: distanceText,
          yFormat: (value: number) => clock(value) ?? "",
          xTitle: `${t("connectPage.facts.distance")} (m)`,
          yTitle: t("connectPage.facts.time"),
          yUnit: { kind: "duration" as const },
        }
      : {
          ticks: DURATION_TICKS,
          xFormat: (value: number) => clock(value) ?? "",
          yFormat: (value: number) => String(Math.round(value)),
          xTitle: t("connectPage.fitness.axisDuration"),
          yTitle:
            kind === "power"
              ? `${t("connectPage.chart.power")} (W)`
              : `${t("connectPage.chart.heartRate")} (bpm)`,
          yUnit: undefined,
        };
  const figures = at === null ? [] : figuresAt(lines, at);
  const anyData = lines.some((line) => line.xs.length > 0);
  return (
    <div className="curves-body">
      <div className="curves-main">
        <ul
          className="curves-legend"
          aria-label={t("connectPage.compare.legend")}
        >
          {lines.map((line, index) => {
            const empty = line.xs.length === 0;
            const owed = owedOf(answer, index, kind);
            const hidden = off.includes(line.key);
            return (
              <li
                key={line.key}
                data-window={line.key}
                data-empty={empty || undefined}
              >
                <span
                  className="swatch"
                  style={{ background: line.colour }}
                  aria-hidden="true"
                />
                <Button
                  variant="ghost"
                  size="sm"
                  aria-pressed={!hidden}
                  onClick={() =>
                    setOff((was) =>
                      hidden
                        ? was.filter((each) => each !== line.key)
                        : [...was, line.key],
                    )
                  }
                >
                  {line.label}
                </Button>
                {empty ? (
                  <span data-note="empty">
                    {t("connectPage.curves.emptyWindow")}
                  </span>
                ) : null}
                {owed > 0 ? (
                  <span data-note="owed">
                    {t("connectPage.curves.owed", { count: owed })}
                  </span>
                ) : null}
                {index > 0 ? (
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label={t("connectPage.compare.remove", {
                      name: line.label,
                    })}
                    onClick={() => props.remove(line.key)}
                  >
                    <span aria-hidden="true">×</span>
                  </Button>
                ) : null}
              </li>
            );
          })}
        </ul>
        <CurveSet
          lines={lines}
          xTicks={shape.ticks}
          xFormat={shape.xFormat}
          yFormat={shape.yFormat}
          {...(shape.yUnit ? { yUnit: shape.yUnit } : {})}
          xTitle={shape.xTitle}
          yTitle={shape.yTitle}
          label={t("connectPage.curves.chartLabel")}
          empty={t("connectPage.compare.curve.none", {
            kind: t(`connectPage.compare.curve.${kind}`),
          })}
          onPick={setOpened}
          onAt={setAt}
        />
        {at !== null ? (
          <ul className="curves-readout" aria-hidden="true">
            {lines.map((line, index) => {
              const figure = figures[index];
              return (
                <li key={line.key} data-window={line.key}>
                  {line.label}: {figure ? shape.yFormat(figure.y) : "–"}
                </li>
              );
            })}
          </ul>
        ) : null}
        {anyData ? (
          <CheckpointTable
            answer={answer}
            kind={kind}
            lines={lines}
            speed={shape.xFormat}
            onOpen={setOpened}
          />
        ) : null}
      </div>
      <PreviewFrame id="curves-preview" label={t("connectPage.curves.preview")}>
        {opened ? <Preview kind="activity" id={opened} /> : null}
      </PreviewFrame>
    </div>
  );
}

function CheckpointTable(props: {
  answer: Answer;
  kind: CurveKind;
  lines: readonly SetLine[];
  speed: (checkpoint: number) => string;
  onOpen: (id: string) => void;
}) {
  const { t } = useTranslation();
  const single = props.lines.length === 1;
  return (
    <table
      className="curves-table"
      aria-label={t("connectPage.curves.checkpoints")}
    >
      <thead>
        <tr>
          <th scope="col">{t("connectPage.curves.checkpoint")}</th>
          {props.lines.map((line) => (
            <th scope="col" key={line.key} data-window={line.key}>
              {line.label}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {props.answer.checkpoints.map((row) => (
          <tr
            key={`${row.kind}-${row.checkpoint}`}
          >
            <th scope="row">{props.speed(row.checkpoint)}</th>
            {row.windows.map((cell, index) => {
              const key = props.lines[index]?.key ?? String(index);
              const text = effortText(props.kind, cell.effort);
              const id = cell.effort.activityId;
              return (
                <td
                  key={key}
                  data-window={key}
                  data-best={cell.best || undefined}
                  onClick={id ? () => props.onOpen(id) : undefined}
                >
                  {text === "" ? (
                    "–"
                  ) : (
                    <>
                      <span data-figure>{text}</span>
                      {cell.changeText ? (
                        <span data-change> {cell.changeText.metricText}</span>
                      ) : null}
                      {single && cell.effort.activity ? (
                        <span data-activity>
                          {" "}
                          {cell.effort.activity.name} ·{" "}
                          {dayText(cell.effort.activity.date)}
                        </span>
                      ) : null}
                    </>
                  )}
                </td>
              );
            })}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
