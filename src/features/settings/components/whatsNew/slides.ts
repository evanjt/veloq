import type { RoutePath } from '@/shared/app/navigation';
import type { ComponentType } from 'react';
import { fitnessTarget } from '@/shared/app/fitnessEntry';
import { SETUP_SLIDES, type SetupSlide } from '../../lib/tour/tourOffer';
import type { ExperimentalSurface } from '../../lib/experimental';
import { ROUTES_LIST_ROUTE, SECTIONS_LIST_ROUTE } from '@/shared/app/insightsListRoutes';
import type { BackupScopes } from '../../lib/autobackup/backupScopes';

/** A slide of an experimental feature names it in `experimental`, and shows only while it is on. */
interface SlideContent extends ExperimentalSurface {
  /** i18n key for slide title */
  titleKey: string;
  /** i18n key for slide body text */
  bodyKey: string;
  /** Picks the body line from the facts in place of `bodyKey`. */
  bodyFor?: (facts: BodyFacts) => string;
  /** MaterialCommunityIcons icon name */
  icon: string;
  /** The picture drawn below the text. Every slide has one, so none shows an empty field. */
  Component: ComponentType;
  /** What the slide asks the athlete to set up, which a tour closed without an answer returns to. */
  setup?: SetupSlide;
  /** A fact the slide shows on. Omit to show on every athlete the other gates let through. */
  when?: keyof SlideFacts;
}

/**
 * The facts a slide's `when` is read from. Null while a fact is pending or could not be read, and
 * a slide with a condition shows on no guess.
 */
export interface SlideFacts {
  /** Automatic backup is on and the recovery key is not saved. */
  backupKeyUnsaved: boolean | null;
  /**
   * The Garmin sign-in can serve this athlete: no intervals.icu account is connected, or the
   * account syncs Garmin.
   */
  garminSignInUseful: boolean | null;
}

/** Whether a slide's condition holds. A slide with no condition always holds. */
export function slideHolds(slide: WhatsNewSlideDefinition, facts: SlideFacts): boolean {
  if (slide.when === undefined) return true;
  return facts[slide.when] === true;
}

/** The facts a slide's body line is picked from. */
export interface BodyFacts {
  backupScopes: BackupScopes;
}

/** The body line a slide shows: `bodyFor` when it picks one, else `bodyKey`. */
export function slideBodyKey(slide: WhatsNewSlideDefinition, facts: BodyFacts): string {
  return slide.bodyFor ? slide.bodyFor(facts) : slide.bodyKey;
}

/** The backup line for what this install carries. Each scope it leaves out is named as left out. */
export function backupBodyKey({ backupScopes }: BodyFacts): string {
  const { activity, wellness } = backupScopes;
  if (activity && wellness) return 'whatsNew.v030.backupBodyOn';
  if (activity) return 'whatsNew.v030.backupBodyActivities';
  if (wellness) return 'whatsNew.v030.backupBodyWellness';
  return 'whatsNew.v030.backupBodyOff';
}

/**
 * A slide that offers Show Me names where it goes and the tip the return pill
 * shows there, so the athlete never lands on a screen with nothing to try.
 */
interface ShowMe {
  /** Route to navigate to when "Show Me" is tapped. */
  showMeRoute: RoutePath;
  /** i18n key for the tip shown on the TourReturnPill after navigating. */
  showMeTip: string;
  /**
   * Swap the route for the athlete's busiest section or route (`resolveShowMeRoute`). With none,
   * the slide offers no Show Me. `showMeRoute` names the list the page belongs to.
   */
  showMeAction?: 'openBusiestSection' | 'openBusiestRoute';
  /**
   * Offer Show Me only once this holds, so it never lands on a screen with nothing in it. Omit to
   * offer it always.
   */
  showMeWhen?: 'cutoverChanged' | 'hasActivities' | 'usesGarmin';
}

interface InfoOnly {
  showMeRoute?: never;
  showMeTip?: never;
  showMeWhen?: never;
  showMeAction?: never;
}

export type WhatsNewSlideDefinition = SlideContent & (ShowMe | InfoOnly);

const MAP_STYLES: WhatsNewSlideDefinition = {
  titleKey: 'whatsNew.v022.mapStylesTitle',
  bodyKey: 'whatsNew.v022.mapStylesBody',
  icon: 'map-legend',
  showMeRoute: '/',
  showMeTip: 'whatsNew.v022.mapStylesTip',
  showMeWhen: 'hasActivities',
  // Load the map preview only when this slide is shown.
  get Component() {
    return require('./MapPreferencesSlide').MapPreferencesSlide;
  },
};

const FITNESS: WhatsNewSlideDefinition = {
  titleKey: 'whatsNew.v022.fitnessTitle',
  bodyKey: 'whatsNew.v022.fitnessBody',
  icon: 'heart-pulse',
  showMeRoute: '/fitness',
  showMeTip: 'whatsNew.v022.fitnessTip',
  showMeWhen: 'hasActivities',
  get Component() {
    return require('./FitnessHeroSlide').FitnessHeroSlide;
  },
};

const BACKUP: WhatsNewSlideDefinition = {
  titleKey: 'whatsNew.v030.backupTitle',
  bodyKey: 'whatsNew.v030.backupBodyOff',
  bodyFor: backupBodyKey,
  icon: 'cloud-upload-outline',
  showMeRoute: '/backup-settings',
  showMeTip: 'whatsNew.v030.backupTip',
  setup: 'backup',
  get Component() {
    return require('./BackupSlide').BackupSlide;
  },
};

const SECTION_PAGE: WhatsNewSlideDefinition = {
  titleKey: 'whatsNew.v040.sectionPageTitle',
  bodyKey: 'whatsNew.v040.sectionPageBody',
  icon: 'chart-timeline-variant',
  showMeRoute: SECTIONS_LIST_ROUTE,
  showMeTip: 'whatsNew.v040.sectionPageTip',
  showMeAction: 'openBusiestSection',
  get Component() {
    return require('./SectionPerformanceSlide').SectionPerformanceSlide;
  },
};

const ROUTES: WhatsNewSlideDefinition = {
  titleKey: 'whatsNew.v040.routesTitle',
  bodyKey: 'whatsNew.v040.routesBody',
  icon: 'map-marker-path',
  showMeRoute: ROUTES_LIST_ROUTE,
  showMeTip: 'whatsNew.v040.routesTip',
  showMeAction: 'openBusiestRoute',
  get Component() {
    return require('./RoutesSlide').RoutesSlide;
  },
};

const NOTIFICATIONS: WhatsNewSlideDefinition = {
  titleKey: 'whatsNew.tutorial.notificationsTitle',
  bodyKey: 'whatsNew.tutorial.notificationsBody',
  icon: 'bell-ring-outline',
  setup: 'notifications',
  get Component() {
    return require('./NotificationsSlide').NotificationsSlide;
  },
};

const GARMIN: WhatsNewSlideDefinition = {
  titleKey: 'whatsNew.tutorial.garminTitle',
  bodyKey: 'whatsNew.tutorial.garminBody',
  icon: 'watch-variant',
  showMeRoute: '/garmin-connector',
  showMeTip: 'whatsNew.tutorial.garminWhy',
  showMeWhen: 'usesGarmin',
  setup: 'garmin',
  experimental: 'garminUpdate',
  get Component() {
    return require('./GarminSlide').GarminSlide;
  },
};

const RECORDING: WhatsNewSlideDefinition = {
  titleKey: 'whatsNew.v040.recordingTitle',
  bodyKey: 'whatsNew.v040.recordingBody',
  icon: 'record-circle-outline',
  showMeRoute: '/record',
  showMeTip: 'whatsNew.v040.recordingTip',
  get Component() {
    return require('./RecordingSlide').RecordingSlide;
  },
};

const LOOK: WhatsNewSlideDefinition = {
  titleKey: 'whatsNew.v040.lookTitle',
  bodyKey: 'whatsNew.v040.lookBody',
  icon: 'palette-outline',
  get Component() {
    return require('./LookSlide').LookSlide;
  },
};

const MAPS_WIDGETS: WhatsNewSlideDefinition = {
  titleKey: 'whatsNew.v040.mapsWidgetsTitle',
  bodyKey: 'whatsNew.v040.mapsWidgetsBody',
  icon: 'terrain',
  showMeRoute: '/map-settings',
  showMeTip: 'whatsNew.v040.mapsWidgetsTip',
  get Component() {
    return require('./MapsWidgetsSlide').MapsWidgetsSlide;
  },
};

const SECTIONS_REBUILT: WhatsNewSlideDefinition = {
  titleKey: 'whatsNew.v040.rebuiltTitle',
  bodyKey: 'whatsNew.v040.rebuiltBody',
  icon: 'history',
  get Component() {
    return require('./SectionsRebuiltSlide').SectionsRebuiltSlide;
  },
};

const CHANGES: WhatsNewSlideDefinition = {
  titleKey: 'whatsNew.v040.changesTitle',
  bodyKey: 'whatsNew.v040.changesBody',
  icon: 'information-outline',
  get Component() {
    return require('./ChangesSlide').ChangesSlide;
  },
};

const SOURCES: WhatsNewSlideDefinition = {
  titleKey: 'whatsNew.v050.sourcesTitle',
  bodyKey: 'whatsNew.v050.sourcesBody',
  icon: 'database-plus-outline',
  get Component() {
    return require('./ReleasePictures').SourcesPicture;
  },
};

const GARMIN_SIGN_IN: WhatsNewSlideDefinition = {
  titleKey: 'whatsNew.v050.garminSignInTitle',
  bodyKey: 'whatsNew.v050.garminSignInBody',
  icon: 'watch-variant',
  when: 'garminSignInUseful',
  get Component() {
    return require('./ReleasePictures').GarminSignInPicture;
  },
};

const BACKUP_KEY: WhatsNewSlideDefinition = {
  titleKey: 'whatsNew.v050.backupKeyTitle',
  bodyKey: 'whatsNew.v050.backupKeyBody',
  icon: 'key-variant',
  showMeRoute: '/recovery-key',
  showMeTip: 'whatsNew.v050.backupKeyTip',
  when: 'backupKeyUnsaved',
  get Component() {
    return require('./ReleasePictures').BackupKeyPicture;
  },
};

const CHANGES_050: WhatsNewSlideDefinition = {
  titleKey: 'whatsNew.v050.changesTitle',
  bodyKey: 'whatsNew.v050.changesBody',
  icon: 'information-outline',
  get Component() {
    return require('./ChangesSlide').ChangesSlide050;
  },
};

const STRENGTH_RECORDING: WhatsNewSlideDefinition = {
  titleKey: 'whatsNew.v050.strengthTitle',
  bodyKey: 'whatsNew.v050.strengthBody',
  icon: 'arm-flex-outline',
  showMeRoute: '/record',
  showMeTip: 'whatsNew.v050.strengthTip',
  get Component() {
    return require('./ReleasePictures').StrengthPicture;
  },
};

const LIBRARY_FILES: WhatsNewSlideDefinition = {
  titleKey: 'whatsNew.v050.libraryTitle',
  bodyKey: 'whatsNew.v050.libraryBody',
  icon: 'database-export-outline',
  showMeRoute: '/backup-export',
  showMeTip: 'whatsNew.v050.libraryTip',
  get Component() {
    return require('./ReleasePictures').LibraryPicture;
  },
};

const LINKED_BROWSER: WhatsNewSlideDefinition = {
  titleKey: 'whatsNew.v050.linkedBrowserTitle',
  bodyKey: 'whatsNew.v050.linkedBrowserBody',
  icon: 'monitor-cellphone',
  showMeRoute: '/linked-devices',
  showMeTip: 'whatsNew.v050.linkedBrowserTip',
  get Component() {
    return require('./ReleasePictures').LinkedBrowserPicture;
  },
};

const POINT_SHEET: WhatsNewSlideDefinition = {
  titleKey: 'whatsNew.v050.pointSheetTitle',
  bodyKey: 'whatsNew.v050.pointSheetBody',
  icon: 'gesture-tap',
  showMeRoute: '/',
  showMeTip: 'whatsNew.v050.pointSheetTip',
  showMeWhen: 'hasActivities',
  get Component() {
    return require('./ReleasePictures').PointSheetPicture;
  },
};

const FIT_COURSE: WhatsNewSlideDefinition = {
  titleKey: 'whatsNew.v050.courseTitle',
  bodyKey: 'whatsNew.v050.courseBody',
  icon: 'map-marker-path',
  get Component() {
    return require('./ReleasePictures').CoursePicture;
  },
};

/**
 * Version → slides registry. Modal only shows if the current version has entries.
 * Future releases just add a new key here.
 */
export const WHATS_NEW_SLIDES: Record<string, WhatsNewSlideDefinition[]> = {
  '0.2.2': [
    MAP_STYLES,
    {
      titleKey: 'whatsNew.v022.heatmapTitle',
      bodyKey: 'whatsNew.v022.heatmapBody',
      icon: 'grid',
      showMeRoute: fitnessTarget({ chart: 'calendar' }),
      showMeTip: 'whatsNew.v022.heatmapTip',
      showMeWhen: 'hasActivities',
      get Component() {
        return require('./HeatmapSlide').HeatmapSlide;
      },
    },
    FITNESS,
  ],
  '0.3.0': [
    {
      titleKey: 'whatsNew.v030.insightsTitle',
      bodyKey: 'whatsNew.v030.insightsBody',
      icon: 'lightbulb-outline',
      showMeRoute: '/insights',
      showMeTip: 'whatsNew.v030.insightsTip',
      showMeWhen: 'hasActivities',
      get Component() {
        return require('./InsightsSlide').InsightsSlide;
      },
    },
    {
      titleKey: 'whatsNew.v030.strengthTitle',
      bodyKey: 'whatsNew.v030.strengthBody',
      icon: 'arm-flex-outline',
      // The strength sub-tab, where the body diagram this slide describes is
      // drawn. Fitness carries no strength surface at all.
      showMeRoute: '/insights?tab=strength',
      showMeTip: 'whatsNew.v030.strengthTip',
      showMeWhen: 'hasActivities',
      get Component() {
        return require('./StrengthSlide').StrengthSlide;
      },
    },
    BACKUP,
  ],
  '0.4.0': [NOTIFICATIONS, GARMIN, RECORDING, LOOK, MAPS_WIDGETS, SECTIONS_REBUILT, CHANGES],
  '0.5.0': [
    BACKUP_KEY,
    SOURCES,
    GARMIN_SIGN_IN,
    STRENGTH_RECORDING,
    LIBRARY_FILES,
    LINKED_BROWSER,
    POINT_SHEET,
    FIT_COURSE,
    CHANGES_050,
  ],
};

/**
 * The first-run tour: the two pages the athlete acts on first, the map style and the
 * notifications, then sections and routes, and backup last. The first load is not a page: the
 * tour's chrome carries it as a line while the sync runs. A release slide that only explains a
 * change, such as the new look, stays in What's New.
 */
const TUTORIAL_SLIDES: WhatsNewSlideDefinition[] = [
  MAP_STYLES,
  NOTIFICATIONS,
  GARMIN,
  RECORDING,
  MAPS_WIDGETS,
  SECTIONS_REBUILT,
  SECTION_PAGE,
  ROUTES,
  BACKUP,
];

/** The setup slides the first-run tour carries and `shown` lets it show, in the order it shows them. */
export function getTutorialSetupSlides(
  shown: (slide: ExperimentalSurface) => boolean
): SetupSlide[] {
  return SETUP_SLIDES.filter((setup) =>
    TUTORIAL_SLIDES.some((slide) => slide.setup === setup && shown(slide))
  );
}

/** The first-run tour limited to the given setup slides, or the whole of it, less the held ones. */
export function getTutorialSlidesFor(
  only: readonly SetupSlide[] | null,
  held: readonly SetupSlide[] = []
): WhatsNewSlideDefinition[] {
  return TUTORIAL_SLIDES.filter((slide) => {
    if (slide.setup !== undefined && held.includes(slide.setup)) return false;
    return only === null || (slide.setup !== undefined && only.includes(slide.setup));
  });
}

/** Compare two semver strings (e.g. '0.2.1' < '0.2.2'). */
export function compareVersions(a: string, b: string): number {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const na = pa[i] ?? 0;
    const nb = pb[i] ?? 0;
    if (na !== nb) return na - nb;
  }
  return 0;
}

/** Collect all slides across versions in semver order (for tutorial mode). */
export function getAllSlides(): WhatsNewSlideDefinition[] {
  return Object.keys(WHATS_NEW_SLIDES)
    .sort(compareVersions)
    .flatMap((v) => WHATS_NEW_SLIDES[v]);
}

/** Collect slides from all versions newer than the given version. */
export function getSlidesSince(version: string): WhatsNewSlideDefinition[] {
  return Object.keys(WHATS_NEW_SLIDES)
    .filter((v) => compareVersions(v, version) > 0)
    .sort(compareVersions)
    .flatMap((v) => WHATS_NEW_SLIDES[v]);
}
