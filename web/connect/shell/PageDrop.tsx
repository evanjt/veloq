// The drop target over the whole page: while files are dragged over any page, a layer says they
// can be dropped, and a drop queues them in the import centre and opens it. A drop the import
// pane took itself is left to it.

import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { readDropped } from '../importFiles';
import { queueFiles, queueWorkoutFiles } from '../importQueue';
import { IMPORT_EXPORT_HREF } from '../library';
import { go, parse } from '../router';

type Transfer = Parameters<typeof readDropped>[0] & { types?: ArrayLike<string> };

/** Whether a drag carries files rather than text or a link from the page. */
export const carriesFiles = (transfer: { types?: ArrayLike<string> } | null | undefined) =>
  Array.from(transfer?.types ?? []).includes('Files');

type DragItem = { kind?: string; webkitGetAsEntry?: () => { isDirectory: boolean } | null };

/** How many files and folders a drag carries, read from its items, which name them before any drop. */
export function dragCounts(transfer: { items?: ArrayLike<DragItem> } | null | undefined): {
  files: number;
  folders: number;
} {
  const counts = { files: 0, folders: 0 };
  for (const item of Array.from(transfer?.items ?? [])) {
    if (item.kind !== 'file') continue;
    if (item.webkitGetAsEntry?.()?.isDirectory) counts.folders += 1;
    else counts.files += 1;
  }
  return counts;
}

/**
 * Queues the files of a drop on the page and opens the import centre on them. A drop on the
 * workouts is read as workouts.
 */
export async function takePageDrop(
  transfer: Transfer,
  open: () => void = () => go(parse(IMPORT_EXPORT_HREF)),
  workouts = false
): Promise<void> {
  const entries = await readDropped(transfer);
  (workouts ? queueWorkoutFiles : queueFiles)(entries);
  open();
}

export function PageDrop({
  enabled,
  workouts = false,
}: {
  enabled: boolean;
  /** Whether the page on screen is the workouts, on a phone that imports them. */
  workouts?: boolean;
}) {
  const { t } = useTranslation();
  const [over, setOver] = useState(false);
  const [counts, setCounts] = useState({ files: 0, folders: 0 });
  useEffect(() => {
    if (!enabled) return undefined;
    // Entering a child fires before leaving its parent, so the layer shows while any is entered.
    let depth = 0;
    const enter = (event: DragEvent) => {
      if (!carriesFiles(event.dataTransfer)) return;
      depth += 1;
      setCounts(dragCounts(event.dataTransfer));
      setOver(true);
    };
    const leave = (event: DragEvent) => {
      if (!carriesFiles(event.dataTransfer)) return;
      depth = Math.max(0, depth - 1);
      if (depth === 0) setOver(false);
    };
    const overPage = (event: DragEvent) => {
      if (carriesFiles(event.dataTransfer)) event.preventDefault();
    };
    const drop = (event: DragEvent) => {
      depth = 0;
      setOver(false);
      if (event.defaultPrevented || !event.dataTransfer || !carriesFiles(event.dataTransfer)) {
        return;
      }
      event.preventDefault();
      void takePageDrop(event.dataTransfer, undefined, workouts).catch(() => undefined);
    };
    window.addEventListener('dragenter', enter);
    window.addEventListener('dragleave', leave);
    window.addEventListener('dragover', overPage);
    window.addEventListener('drop', drop);
    return () => {
      window.removeEventListener('dragenter', enter);
      window.removeEventListener('dragleave', leave);
      window.removeEventListener('dragover', overPage);
      window.removeEventListener('drop', drop);
      setOver(false);
    };
  }, [enabled, workouts]);
  return over ? (
    <div id="page-drop" className="page-drop" aria-hidden="true">
      <div className="page-drop-card">
        <h2>{t('connectPage.import.dropTitle')}</h2>
        <p id="page-drop-counts">
          {t('connectPage.import.dropFiles', { count: counts.files })}
          {counts.folders > 0
            ? `, ${t('connectPage.import.dropFolders', { count: counts.folders })}`
            : null}
        </p>
        <p>{t('connectPage.import.dropNothingSent')}</p>
      </div>
    </div>
  ) : null;
}
