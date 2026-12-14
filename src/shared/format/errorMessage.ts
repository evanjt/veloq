/**
 * The message of a thrown value: an Error's own message, else its string form.
 * `fallback` replaces the text for a null or undefined value.
 */
export function errorMessage(cause: unknown, fallback?: string): string {
  if (cause instanceof Error) return cause.message;
  if (cause == null && fallback !== undefined) return fallback;
  return String(cause);
}
