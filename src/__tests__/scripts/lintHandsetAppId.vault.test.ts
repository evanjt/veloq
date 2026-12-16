import { join } from 'node:path';
import { removeTrees, runScript, writeTree } from '../__shared__/scriptFixture';

const GUARD = join(__dirname, '../../../scripts/lint-handset-app-id.mjs');

function run(files: Record<string, string>) {
  return runScript(GUARD, ['--root', writeTree(files)]);
}

describe('handsetAppIdGuard', () => {
  /**
   * Scenario: a handset script spells the development package id, so a run
   * against another variant drives or pulls from the wrong package.
   *
   * Expected behaviour: the guard fails a shell script naming either id on a
   * line that is not a comment, and leaves the helper and comments alone.
   */
  afterAll(removeTrees);

  it('fails a script that spells the development id', () => {
    const { status, output } = run({ 'scripts/measure-x.sh': 'PKG=com.veloq.app.dev\n' });

    expect(status).toBe(1);
    expect(output).toContain('scripts/measure-x.sh:1');
  });

  it('fails the production id too, and an id inside a path', () => {
    const { status, output } = run({
      'scripts/pull-x.sh': 'adb pull /data/data/com.veloq.app/files/routes.db .\n',
    });

    expect(status).toBe(1);
    expect(output).toContain('scripts/pull-x.sh:1');
  });

  it('passes a script that reads the id from the helper, and comment lines', () => {
    const { status } = run({
      'scripts/ok.sh':
        '# drives com.veloq.app.dev by default\n. lib/maestro-app-id.sh\nPKG=$(veloq_maestro_app_id .)\n',
      'scripts/lib/maestro-app-id.sh': 'echo com.veloq.app.dev\n',
    });

    expect(status).toBe(0);
  });

  it('allows the script that captures the production fixture on purpose', () => {
    const { status } = run({
      'scripts/capture-v12-fixture.sh': 'adb pull /data/data/com.veloq.app/x\n',
    });

    expect(status).toBe(0);
  });
});
