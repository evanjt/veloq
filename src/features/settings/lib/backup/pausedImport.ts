import { getEngine, isEngineReady } from '@/shared/native/engine';
type Backup = typeof import('./backup');
type Outcome = Awaited<ReturnType<Backup['resumeRecordImport']>>;

/**
 * Finish a paused record import, reading whether one waits before the backup module is loaded: a
 * launch with nothing paused, the usual one, never evaluates it.
 */
export async function resumePausedRecordImport(): Promise<Outcome> {
  const engine = getEngine();
  if (!engine || !isEngineReady()) return null;
  const waiting = await engine.getUnplacedBackupRecords();
  if (!waiting.some((record) => record.reason === 'import_paused')) return null;
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- loaded only when an import waits.
  const { resumeRecordImport } = require('./backup') as Backup;
  return resumeRecordImport();
}
