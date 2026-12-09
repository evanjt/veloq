// Cutting a section from one ride. The ends are the brush on the charts, or two
// grips dragged along the track on the map, or the distances typed here; the
// three read and write the page's one range, so they never disagree. Save sends
// `section.create` with that range of the stored track, and the toast's undo
// takes the new section out again. The engine stores and measures it. The panel
// opens with no range; Create waits for one, and leaving with a name or a moved
// range asks first.

import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import type { IndexRange } from "../charts/scale";
import { distanceUnit, km } from "../format";
import type { QueryClient } from "../query";
import { leavesPage } from "../router";
import {
  createAsk,
  escapeAction,
  indexAtDistance,
  keepsEnough,
  moved,
  type Handle,
} from "../sectionBounds";
import { Alert, Button, Card, ConfirmDialog, TextField } from "../ui";
import { DistanceField } from "./DistanceField";
import { useBatch } from "../useBatch";
import { useLeaveGuard } from "../useLeaveGuard";

/** The range as the span helpers take it. */
const spanOf = (range: IndexRange) => ({ start: range.from, end: range.to });

export function CreateSectionPanel(props: {
  /** The activity the section is cut from. */
  id: string;
  sport: string;
  /** Metres from the start at each sample. */
  distance: readonly number[];
  /** The ends chosen so far; null until the charts are brushed or an end is set. */
  range: IndexRange | null;
  queries: QueryClient;
  onRange: (range: IndexRange) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const { distance, range, onClose } = props;
  const [name, setName] = useState("");
  const [saving, setSaving] = useState(false);
  const [discarding, setDiscarding] = useState(false);
  const [opened] = useState(range);
  const batch = useBatch(props.queries, t("connectPage.routes.editFailed"));
  const whole = { start: 0, end: Math.max(0, distance.length - 1) };

  const dirty =
    name !== "" || range?.from !== opened?.from || range?.to !== opened?.to;
  useLeaveGuard(
    { screen: "activity", id: props.id, query: [] },
    dirty,
    t("connectPage.sections.boundsDiscardTitle"),
    leavesPage,
  );
  const leave = () =>
    escapeAction(dirty) === "close" ? onClose() : setDiscarding(true);

  useEffect(() => {
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      // Escape in a text field leaves the field; the panel stays.
      const target = event.target as HTMLElement | null;
      if (target && ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName)) {
        target.blur?.();
        return;
      }
      event.preventDefault();
      leave();
    };
    window.addEventListener("keydown", escape, true);
    return () => window.removeEventListener("keydown", escape, true);
  });

  const put = (handle: Handle, metres: number) => {
    const index = indexAtDistance(distance, metres);
    if (index === null) return;
    const next = moved(range ? spanOf(range) : whole, handle, index, whole);
    props.onRange({ from: next.start, to: next.end });
  };

  const span = range ? spanOf(range) : null;
  const long = range
    ? (distance[range.to] ?? 0) - (distance[range.from] ?? 0)
    : 0;
  const enough = span !== null && keepsEnough(span);

  async function save() {
    if (saving || !enough || !span) return;
    setSaving(true);
    const label = name.trim();
    const ok = await batch.run(
      [
        {
          method: "section.create",
          params: createAsk(props.id, span, props.sport, name),
        },
      ],
      label
        ? t("connectPage.activity.createdNamed", { name: label })
        : t("connectPage.activity.created"),
      (answers) => {
        const made = (answers[0] as { sectionId?: string } | undefined)
          ?.sectionId;
        return made
          ? [{ method: "section.disable", params: { id: made } }]
          : [];
      },
      t("connectPage.sections.undo"),
      (answers) => {
        const made = (answers[0] as { sectionId?: string } | undefined)
          ?.sectionId;
        return made
          ? {
              label: t("connectPage.sections.open"),
              href: `#/section/${encodeURIComponent(made)}`,
            }
          : undefined;
      },
    );
    setSaving(false);
    if (ok) props.onClose();
  }

  return (
    <Card id="create-section" label={t("connectPage.activity.createSection")}>
      <h2 className="panel-title">{t("connectPage.activity.createSection")}</h2>
      <p className="meta">{t("connectPage.activity.createHint")}</p>
      <div className="create-fields">
        <DistanceField
          label={t("connectPage.activity.createStart", {
            unit: distanceUnit(),
          })}
          metres={range ? distance[range.from] : undefined}
          onCommit={(metres) => put("start", metres)}
        />
        <DistanceField
          label={t("connectPage.activity.createEnd", { unit: distanceUnit() })}
          metres={range ? distance[range.to] : undefined}
          onCommit={(metres) => put("end", metres)}
        />
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <TextField
            label={t("connectPage.routes.name")}
            value={name}
            onChange={setName}
          />
        </form>
        <p className="create-length">
          <span className="meta">{t("connectPage.routes.sortDistance")}</span>{" "}
          <output id="create-length">{range ? km(long) : "–"}</output>
        </p>
      </div>
      {enough || !range ? null : (
        <Alert tone="error">{t("connectPage.sections.boundsTooShort")}</Alert>
      )}
      {batch.refusal ? <Alert tone="error">{batch.refusal}</Alert> : null}
      <div className="section-actions create-footer">
        <Button
          variant="primary"
          disabled={!enough}
          disabledReason={batch.blocked ? t(batch.blocked) : undefined}
          busy={saving}
          onClick={() => void save()}
        >
          {t("connectPage.activity.createSave")}
        </Button>
        <Button onClick={leave}>{t("connectPage.sections.cancel")}</Button>
      </div>
      <ConfirmDialog
        open={discarding}
        title={t("connectPage.sections.boundsDiscardTitle")}
        description={t("connectPage.sections.boundsDiscardBody")}
        confirmLabel={t("connectPage.sections.boundsDiscard")}
        cancelLabel={t("connectPage.sections.boundsKeepEditing")}
        onConfirm={() => {
          setDiscarding(false);
          onClose();
        }}
        onClose={() => setDiscarding(false)}
      />
    </Card>
  );
}
