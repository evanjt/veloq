/**
 * Scenario: an activity's export sheet is opened over a ride with a GPS track, an indoor session
 * with only timed samples, and an activity with neither.
 *
 * Expected behaviour: GPX is offered only with a track, FIT with any timed samples, and a format
 * that is not offered says why.
 */
import { activityExportAvailability } from '@/features/activity/lib/activityExportAvailability';

describe('activityExportAvailability', () => {
  it('offers both formats for a ride with a track', () => {
    expect(
      activityExportAvailability({ hasTrack: true, hasSamples: true, hasSets: false })
    ).toEqual({
      gpx: { available: true },
      fit: { available: true },
      json: false,
      csv: false,
    });
  });

  it('offers FIT without a track and names the track as what GPX lacks', () => {
    expect(
      activityExportAvailability({ hasTrack: false, hasSamples: true, hasSets: false })
    ).toEqual({
      gpx: { available: false, reason: 'export.noTrack' },
      fit: { available: true },
      json: false,
      csv: false,
    });
  });

  it('offers neither without samples and says so for both', () => {
    expect(
      activityExportAvailability({ hasTrack: false, hasSamples: false, hasSets: false })
    ).toEqual({
      gpx: { available: false, reason: 'export.noTrack' },
      fit: { available: false, reason: 'export.noSamples' },
      json: false,
      csv: false,
    });
  });

  it('counts a track as samples, since a track is timed rows', () => {
    expect(
      activityExportAvailability({ hasTrack: true, hasSamples: false, hasSets: false }).fit
    ).toEqual({
      available: true,
    });
  });

  it('offers JSON and CSV for a session with strength sets, track or not', () => {
    expect(
      activityExportAvailability({ hasTrack: false, hasSamples: false, hasSets: true })
    ).toMatchObject({ json: true, csv: true });
  });

  it('offers neither JSON nor CSV without strength sets', () => {
    expect(
      activityExportAvailability({ hasTrack: true, hasSamples: true, hasSets: false })
    ).toMatchObject({ json: false, csv: false });
  });

  it('says the times are not downloaded for a track with none, rather than offering a file', () => {
    expect(
      activityExportAvailability({
        hasTrack: true,
        hasSamples: false,
        hasSets: false,
        trackWithoutTimes: true,
      }).fit
    ).toEqual({ available: false, reason: 'export.noTimes' });
  });
});
