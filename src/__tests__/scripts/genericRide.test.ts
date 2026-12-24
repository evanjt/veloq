/**
 * Scenario: a non-English bundle calls any activity by the cycling noun.
 * Expected behaviour: the key is named, and the same sentence in neutral words passes.
 */
import { spawnSync } from 'child_process';
import path from 'path';

const lib = path.join(__dirname, '../../../scripts/lib/genericRide.mjs');

function paths(locale: string, entries: [string, string][]): string[] {
  const code = `const m = await import(${JSON.stringify(lib)});
    console.log(JSON.stringify(m.rideNounPaths(${JSON.stringify(locale)}, new Map(${JSON.stringify(entries)}))));`;
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', code], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(r.stderr);
  return JSON.parse(r.stdout);
}

describe('rideNounPaths', () => {
  it('names a German key that says Fahrt for any activity', () => {
    expect(
      paths('de-DE', [
        ['importCollection.headlineNew', 'Neue Fahrten'],
        ['importCollection.resultAdded', 'Aktivitäten hinzugefügt'],
      ])
    ).toEqual(['importCollection.headlineNew']);
  });

  it('matches the noun only as a word and skips languages with no entry', () => {
    expect(paths('de-DE', [['a', 'Fahrtzeit']])).toEqual([]);
    expect(paths('fr', [['a', 'Sorties ajoutées']])).toEqual([]);
  });

  it('does not read a Japanese slide exercise as the cycling noun', () => {
    expect(paths('ja', [['exerciseLabels.wall_slide', 'ウォールスライド']])).toEqual([]);
    expect(paths('ja', [['a', 'ライドを開く']])).toEqual(['a']);
  });

  it('lets a Chinese turbo trainer pass but names a ride', () => {
    expect(paths('zh-Hans', [['a', '室内、骑行台和泳池训练']])).toEqual([]);
    expect(paths('zh-Hans', [['a', '此次骑行']])).toEqual(['a']);
  });

  it('lets an exercise label that names the sport stand, in every language with a noun', () => {
    expect(paths('de-DE', [['exerciseLabels.ride', 'Fahrt']])).toEqual([]);
    expect(paths('nl', [['exerciseLabels.ride', 'Rit']])).toEqual([]);
    expect(paths('ja', [['exerciseLabels.ride', 'ライド']])).toEqual([]);
    expect(paths('zh-Hans', [['exerciseLabels.bike', '骑行']])).toEqual([]);
    expect(paths('de-DE', [['importCollection.exerciseLabels', 'Neue Fahrten']])).toEqual([
      'importCollection.exerciseLabels',
    ]);
  });

  it('lets a sport name under activityTypes stand', () => {
    expect(
      paths('pt-BR', [
        ['activityTypes.Ride', 'Pedalada'],
        ['backup.statusRides_one', '{{count}} pedalada'],
      ])
    ).toEqual(['backup.statusRides_one']);
  });
});
