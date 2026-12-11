// The detection settings pane: the phone's route matching switch, its two
// grouping numbers and its five section parameters. Each control asks its
// write and reads `detection.settings` again, so the pane shows what the
// phone holds; a refusal shows the engine's own message. A phone that lists the
// preview methods also offers the detection lab, where a value is tried on the
// map before it is kept.

import { Alert, LinkButton, Skeleton, Switch, TextField, WriteReason } from './ui';
import { useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ParseKeys } from 'i18next';

import { labHref, labListed } from './detectionLab';
import { DETECTION_FIELDS, detectionWrite, enabledWrite } from './detectionSettings';
import type { DetectionSettings } from './detectionSettings';
import { ReadNotice } from './shell/StatePanes';
import { useQueries, useRead } from './useRead';
import { useSavedWrite } from './useSavedWrite';

type Notice = { key: ParseKeys } | null;

export function DetectionPane() {
  const { t } = useTranslation();
  const queries = useQueries();
  const read = useRead('detection.settings', {} as never);
  const { save, refusal, clearRefusal, blocked } = useSavedWrite(['detection.settings']);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [notice, setNotice] = useState<Notice>(null);
  // The field the last refused edit came from, or null for the switch.
  const [noticeAt, setNoticeAt] = useState<string | null>(null);
  const held = read.data as DetectionSettings | undefined;

  const send = useCallback(
    async (
      change: { method: string; params: object },
      previous?: { method: string; params: object }
    ) => {
      // The write reads the settings again, so the pane shows what the phone holds.
      const taken = await save(change, {
        ...(previous ? { previous } : {}),
        optimistic:
          change.method === 'detection.setEnabled'
            ? [
                {
                  method: 'detection.settings',
                  args: {},
                  update: (current: DetectionSettings, params: { enabled: boolean }) => ({
                    ...current,
                    enabled: params.enabled,
                  }),
                },
              ]
            : [],
      });
      if (taken) {
        setNotice(null);
        setDrafts({});
      }
    },
    [save]
  );

  if (read.error && !held)
    return (
      <ReadNotice
        error={read.error}
        subject={t('connectPage.read.subject.detection')}
        onRetry={read.retry}
      />
    );
  if (!held) {
    return (
      <div id="detection-loading">
        <Skeleton lines={6} label={t('connectPage.read.loading')} />
      </div>
    );
  }

  return (
    <div id="detection-pane">
      <WriteReason reason={blocked ? t(blocked) : undefined} />
      <div className="settings-row">
        <Switch
          id="detection-enabled"
          label={t('settings.routeMatching')}
          checked={held.enabled}
          disabled={blocked !== null}
          onChange={(checked) => {
            setNoticeAt(null);
            void send(enabledWrite(checked), enabledWrite(held.enabled));
          }}
        />
      </div>
      <p className="note">{t('connectPage.settings.detection.enabledNote')}</p>
      {held.enabled ? null : <p className="note">{t('settings.routeMatchingOff')}</p>}
      {labListed((method) => queries.lists(method)) ? (
        <p className="settings-row">
          <LinkButton id="detection-lab-entry" href={labHref()}>
            {t('connectPage.detectionLab.previewOnMap')}
          </LinkButton>
        </p>
      ) : null}
      <ul className="settings-list">
        {DETECTION_FIELDS.map((field) => {
          const draft = drafts[field.key] ?? String(field.read(held));
          const commit = () => {
            setNoticeAt(field.key);
            const write = detectionWrite(held, field.key, draft);
            if (write.ok) {
              // Undo sends the record as the phone held it before this edit.
              void send(write, {
                method: write.method,
                params: field.group === 'strictness' ? held.strictness : held.sectionConfig,
              });
            } else {
              clearRefusal();
              setNotice(write.error ? { key: write.error } : null);
              if (!write.error) setDrafts({});
            }
          };
          return (
            <li key={field.key} className="settings-row">
              <form
                onSubmit={(event) => {
                  event.preventDefault();
                  commit();
                }}
              >
                <TextField
                  id={`detection-${field.key}`}
                  label={t(field.label)}
                  beside
                  inputMode="decimal"
                  disabled={blocked !== null}
                  value={draft}
                  onChange={(next) => setDrafts((current) => ({ ...current, [field.key]: next }))}
                  onBlur={commit}
                  onKeyDown={(event) => {
                    if (event.key !== 'Escape') return;
                    event.preventDefault();
                    clearRefusal();
                    setNotice(null);
                    setDrafts(({ [field.key]: _typed, ...rest }) => rest);
                  }}
                />
              </form>
              {noticeAt === field.key && (notice || refusal) ? (
                <Alert tone="error" id="detection-notice">
                  {notice ? t(notice.key) : refusal}
                </Alert>
              ) : null}
            </li>
          );
        })}
      </ul>
      {(notice || refusal) && noticeAt === null ? (
        <Alert tone="error" id="detection-notice">
          {notice ? t(notice.key) : refusal}
        </Alert>
      ) : null}
    </div>
  );
}
