// A banner that appears on its own is spoken by a screen reader: Android
// through a live region on its outer view, iOS through an announcement when
// it mounts. Each listed banner declares both, or draws the shared
// NoticeBanner or FloatingPill, which are listed and declare both for it. A
// result, error or fallback that appears in place does the same through `StatusLine` or
// `InlineNotice`, which each carry both, so each listed file renders one, and
// so does every error boundary under src/shared/ui, including one added later.
export default {
  catches:
    'an offline, save-error or sync banner that appears with no live region or announcement, so a screen reader says nothing',
  pathspec: ['src'],
  check(sources) {
    const out = [];
    const statusOwner = 'src/shared/ui/StatusLine.tsx';
    const inlineOwner = 'src/shared/ui/InlineNotice.tsx';
    const statusFiles = [
      'src/features/auth/screens/LoginScreen.tsx',
      'src/app/detection-settings.tsx',
      'src/features/recording/screens/ReviewScreen.tsx',
      'src/features/auth/components/SessionExpiredNotice.tsx',
      'src/features/settings/components/backup/BackupSummary.tsx',
      'src/features/settings/components/backup/BackupExport.tsx',
      'src/features/settings/components/WebdavConfigForm.tsx',
      'src/features/recording/components/UploadPermissionNotice.tsx',
      'src/shared/ui/EmptyState.tsx',
      'src/shared/ui/ErrorState.tsx',
      'src/shared/ui/BodyNotDownloaded.tsx',
    ];
    for (const ownerFile of [statusOwner, inlineOwner]) {
      const owner = sources.get(ownerFile);
      if (owner === undefined) out.push(`${ownerFile}  is gone, and every status it drew`);
      else if (
        !owner.includes('accessibilityLiveRegion=') ||
        !owner.includes('useAnnounceOnAppear(')
      )
        out.push(`${ownerFile}  no longer carries both a live region and an announcement`);
    }
    const boundaries = [...sources.keys()].filter((file) =>
      /^src\/shared\/ui\/[A-Za-z]+ErrorBoundary\.tsx$/.test(file)
    );
    if (boundaries.length === 0) out.push('found no error boundary under src/shared/ui');
    for (const file of [...statusFiles, ...boundaries]) {
      const text = sources.get(file);
      if (text === undefined) {
        out.push(`${file}  is gone: remove it from this list`);
        continue;
      }
      if (!text.includes('<StatusLine') && !text.includes('<InlineNotice'))
        out.push(`${file}  shows a status outside a StatusLine`);
    }
    const bannerFiles = [
      'src/shared/ui/NoticeBanner.tsx',
      'src/shared/ui/FloatingPill.tsx',
      'src/features/recording/components/SaveErrorBanner.tsx',
      'src/features/maps/components/timeline/SyncProgressBanner.tsx',
      'src/shared/ui/SyncErrorBanner.tsx',
      'src/shared/ui/StartupErrorBanner.tsx',
      'src/features/routes/components/TrackFetchPill.tsx',
      'src/shared/app/EngineInitBanner.tsx',
      'src/shared/app/DemoBanner.tsx',
      'src/features/maps/components/TerrainUnavailableNotice.tsx',
      'src/features/recording/components/StatusSlot.tsx',
      'src/features/recording/components/TimerHeader.tsx',
    ];
    for (const file of bannerFiles) {
      const text = sources.get(file);
      if (text === undefined) {
        out.push(`${file}  is fixed: remove it from this list`);
        continue;
      }
      if (
        file !== 'src/shared/ui/NoticeBanner.tsx' &&
        file !== 'src/shared/ui/FloatingPill.tsx' &&
        (text.includes('<NoticeBanner') ||
          text.includes('<InlineNotice') ||
          text.includes('<FloatingPill'))
      )
        continue;
      if (!text.includes('accessibilityLiveRegion='))
        out.push(`${file}  has no accessibilityLiveRegion`);
      if (!text.includes('useAnnounceOnAppear(')) out.push(`${file}  never announces on iOS`);
    }
    return out;
  },
  fix: 'draw the banner with NoticeBanner, or give its view an accessibilityLiveRegion and call useAnnounceOnAppear with its text; draw a result, error or fallback inside a StatusLine or an InlineNotice',
};
