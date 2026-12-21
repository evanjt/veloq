/**
 * Scenario: an iOS build is qualified on a remote Mac from a tree that is not
 * the branch it claims to be. Snapshot trees there carried synthetic commits,
 * so the stamp named a sha that is on no branch, and the app on the simulator
 * carried an empty `buildCommit`, so nobody could say what had been run.
 *
 * Expected behaviour: the gate pushes the sha, builds the gate tree only when
 * its stamp is that sha, refuses a simulator that is not booted, and refuses a
 * record whose installed `buildCommit` or flows do not hold up. A step that
 * fails is named.
 */

const { recordProblems, stampProblem } = require('../../../scripts/lib/ios-gate.js');

const SHA = '4a1c9e0b7d2f3e8a6b5c4d3e2f1a0b9c8d7e6f5a';

describe('the stamp of the gate tree', () => {
  it('passes when it is the pushed sha, at any abbreviation', () => {
    expect(stampProblem('4a1c9e0b7', SHA)).toBeNull();
    expect(stampProblem('4a1c9e0b7d2f', SHA)).toBeNull();
  });

  it('is refused when it names another commit', () => {
    expect(stampProblem('767ed98aa', SHA)).toMatch(/767ed98aa.*4a1c9e0b7d2f/);
  });

  it('is refused when the tree differs from the commit', () => {
    expect(stampProblem('4a1c9e0b7+3c9e04b1', SHA)).toMatch(/differs/);
  });

  it('is refused when it is empty or too short to name a commit', () => {
    expect(stampProblem('', SHA)).toMatch(/no stamp/);
    expect(stampProblem('4a1c', SHA)).not.toBeNull();
  });
});

describe('a gate record', () => {
  const green = {
    sha: SHA,
    installedBuildCommit: '4a1c9e0b7',
    flows: { passed: ['smoke', 'map-comprehensive'], failed: [] },
  };

  it('passes when the installed app is the sha and every flow passed', () => {
    expect(recordProblems(green, SHA)).toEqual([]);
  });

  it('is refused when the installed buildCommit differs from the sha', () => {
    const problems = recordProblems({ ...green, installedBuildCommit: '767ed98aa' }, SHA);
    expect(problems.join('\n')).toMatch(/installed.*767ed98aa/);
  });

  it('is refused when the installed app carries no buildCommit', () => {
    const problems = recordProblems({ ...green, installedBuildCommit: '' }, SHA);
    expect(problems.join('\n')).toMatch(/installed/);
  });

  it('is refused when the record is for another sha', () => {
    expect(recordProblems({ ...green, sha: '9'.repeat(40) }, SHA).join('\n')).toMatch(/record/);
  });

  it('is refused when a flow failed, naming it', () => {
    const record = { ...green, flows: { passed: ['smoke'], failed: ['map-comprehensive'] } };
    expect(recordProblems(record, SHA).join('\n')).toMatch(/map-comprehensive/);
  });

  it('is refused when no flow ran', () => {
    const record = { ...green, flows: { passed: [], failed: [] } };
    expect(recordProblems(record, SHA).join('\n')).toMatch(/no flow/);
  });

  it('is refused when a step failed, naming it', () => {
    const record = { ...green, failedStep: 'prebuild' };
    expect(recordProblems(record, SHA).join('\n')).toMatch(/prebuild/);
  });
});
