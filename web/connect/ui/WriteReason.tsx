// The line that says why a pane's controls cannot change anything now, drawn once beside the
// controls it covers. A disabled input cannot be focused, so the reason is text on the page rather
// than something a focus would announce.

export function WriteReason({ reason }: { reason: string | undefined }) {
  if (!reason) return null;
  return (
    <p data-kit="write-reason" role="note">
      {reason}
    </p>
  );
}
