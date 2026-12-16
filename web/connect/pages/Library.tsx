// Library on the sectioned pattern: what the phone holds and how it gets in and out. Status,
// sources, import, export and backup are sections of this page; Recordings renders inside the same
// frame at its own address. `#/library` opens on Status.

import { useTranslation } from 'react-i18next';

import { ExportPane } from '../ExportPane';
import { ImportPane } from '../ImportPane';
import { SourcesPane } from '../SourcesPane';
import { openSink } from '../archiveSink';
import { exportRequestOf } from '../exportBuilder';
import { LONE_TRACKS_METHOD, STRENGTH_METHOD } from '../importFiles';
import { LIBRARY_SECTIONS, shownLibrarySection } from '../library';
import { browserHolds } from '../linkedDevices';
import { usePageName } from '../shell/pageName';
import { ReadNotice } from '../shell/StatePanes';
import { BackupStatus, LibraryStatus } from '../settingsParts';
import { useSettingsReads, type SettingsReads } from '../settingsReads';
import { Skeleton } from '../ui';
import { useQueries } from '../useRead';
import { LibraryFrame } from './LibraryFrame';
import type { PageProps } from './types';

function SectionBody({
  section,
  reads,
  transfer,
}: {
  section: string;
  reads: Readonly<SettingsReads>;
  transfer: PageProps;
}) {
  const queries = useQueries();
  switch (section) {
    case 'sources':
      return <SourcesPane reads={reads} query={transfer.route.query ?? []} />;
    case 'import':
      return (
        <ImportPane
          upload={transfer.snapshot.upload}
          notice={transfer.snapshot.writeNotice}
          importArchive={transfer.session.importArchive}
          stopImport={transfer.session.stopImport}
          confirmImport={transfer.session.confirmImport}
          takesLoneTracks={queries.lists(LONE_TRACKS_METHOD)}
          takesStrength={queries.lists(STRENGTH_METHOD)}
          canImport={browserHolds(reads['status.linkedDevices'], 'import')}
        />
      );
    case 'export':
      return (
        <ExportPane
          {...exportRequestOf(transfer.route)}
          libraryExport={transfer.snapshot.libraryExport}
          exportLibrary={async (options, fileName) => {
            // The save picker needs the click, so the file is chosen before the phone is asked.
            const sink = await openSink(fileName).catch(() => null);
            if (sink) await transfer.session.exportLibrary(options, sink);
          }}
        />
      );
    case 'backup':
      return <BackupStatus reads={reads} />;
    default:
      return <LibraryStatus reads={reads} />;
  }
}

export function LibraryPage(props: PageProps) {
  const { route } = props;
  const { reads, errors, loading, retry } = useSettingsReads();
  const { t } = useTranslation();
  const first = Object.values(errors)[0];
  const section = shownLibrarySection(route.id);
  const entry = LIBRARY_SECTIONS.find((candidate) => candidate.section === section);
  // The top bar names the section once the address does; `#/library` keeps the page's own title.
  usePageName(route.id && entry ? t(entry.title) : null);
  return (
    <>
      {first && Object.keys(reads).length === 0 ? (
        <ReadNotice
          error={first}
          subject={t('connectPage.read.subject.settings')}
          onRetry={retry}
        />
      ) : null}
      {loading && Object.keys(reads).length === 0 && !first ? (
        <Skeleton lines={6} label={t('connectPage.read.loading')} />
      ) : null}
      <LibraryFrame current={entry?.href ?? ''}>
        {entry ? (
          <h2 id="library-title" className="panel-title">
            {t(entry.title)}
          </h2>
        ) : null}
        <SectionBody section={section} reads={reads} transfer={props} />
      </LibraryFrame>
    </>
  );
}
