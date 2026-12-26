import {
  WHATS_NEW_SLIDES,
  getSlidesSince,
  getTutorialSlidesFor,
  slideHolds,
} from '@/features/settings/components/whatsNew/slides';
import enGB from '@/i18n/locales/en-GB.json';

const GARMIN_SIGN_IN_TITLE = 'whatsNew.v050.garminSignInTitle';
const CHANGES_TITLE = 'whatsNew.v050.changesTitle';
const SECTIONS_REBUILT_TITLE = 'whatsNew.v040.rebuiltTitle';

function offered(facts: Parameters<typeof slideHolds>[1]): string[] {
  return getSlidesSince('0.4.1')
    .filter((slide) => slideHolds(slide, facts))
    .map((slide) => slide.titleKey);
}

describe('the slides an update from 0.4.1 offers', () => {
  it('offers the changes slide and not the Garmin sign-in to an athlete with only intervals.icu', () => {
    const titles = offered({ backupKeyUnsaved: false, garminSignInUseful: false });
    expect(titles).toContain(CHANGES_TITLE);
    expect(titles).not.toContain(GARMIN_SIGN_IN_TITLE);
  });

  it('offers the Garmin sign-in to an athlete it can serve', () => {
    expect(offered({ backupKeyUnsaved: false, garminSignInUseful: true })).toContain(
      GARMIN_SIGN_IN_TITLE
    );
  });

  it('holds the Garmin sign-in back while the fact is unread', () => {
    expect(offered({ backupKeyUnsaved: false, garminSignInUseful: null })).not.toContain(
      GARMIN_SIGN_IN_TITLE
    );
  });
});

describe('the first-run tour leaves out a slide that only explains a change', () => {
  it('keeps the sections-rebuilt slide in the 0.4.0 release list and out of the tour', () => {
    expect(getTutorialSlidesFor(null).map((slide) => slide.titleKey)).not.toContain(
      SECTIONS_REBUILT_TITLE
    );
    expect(WHATS_NEW_SLIDES['0.4.0'].map((slide) => slide.titleKey)).toContain(
      SECTIONS_REBUILT_TITLE
    );
  });
});

describe('the 0.5.0 changes lines say how much moves and for how long', () => {
  const lines = enGB.whatsNew.v050;

  it('says a few sections in every ten can show fewer visits', () => {
    expect(lines.changesPassesCaption).toMatch(
      /a few sections in every ten can show fewer visits, some by a lot, and a best can move with them/i
    );
  });

  it('says elevation fills in over the days after the update', () => {
    expect(lines.changesElevationCaption).toMatch(/fills in over the days after the update/);
  });

  it('says a map-corrected climb changes when its file arrives, not at the update', () => {
    expect(lines.changesClimbCaption).toMatch(/changes when that activity's file arrives/);
    expect(lines.changesClimbCaption).toMatch(/not at the update/);
  });
});
