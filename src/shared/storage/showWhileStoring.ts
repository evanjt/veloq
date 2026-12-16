/**
 * Show a choice at once and take it back if it could not be stored.
 *
 * `write` resolves false when the store refused, which is `setSetting`'s
 * answer. `restore` shows the stored value again. Resolves false when it did.
 */
export async function showWhileStoring(
  show: () => void,
  write: () => Promise<boolean | void>,
  restore: () => void
): Promise<boolean> {
  show();
  if ((await write()) !== false) return true;
  restore();
  return false;
}
