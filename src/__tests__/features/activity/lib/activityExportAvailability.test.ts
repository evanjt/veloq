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
    expect(activityExportAvailability({ hasTrack: true, hasSamples: true })).toEqual({
      gpx: { available: true },
      fit: { available: true },
    });
  });

  it('offers FIT without a track and names the track as what GPX lacks', () => {
    expect(activityExportAvailability({ hasTrack: false, hasSamples: true })).toEqual({
      gpx: { available: false, reason: 'export.noTrack' },
      fit: { available: true },
    });
  });

  it('offers neither without samples and says so for both', () => {
    expect(activityExportAvailability({ hasTrack: false, hasSamples: false })).toEqual({
      gpx: { available: false, reason: 'export.noTrack' },
      fit: { available: false, reason: 'export.noSamples' },
    });
  });

  it('counts a track as samples, since a track is timed rows', () => {
    expect(activityExportAvailability({ hasTrack: true, hasSamples: false }).fit).toEqual({
      available: true,
    });
  });
});
