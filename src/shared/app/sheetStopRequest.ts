/**
 * The native props that ask an open Android sheet to settle at a stop, with no second
 * presentation. `sheetStopRequest` is a prop an install patch adds to the native screen, so the
 * stack's prop types do not name it, and no screen writes the name itself.
 *
 * A request is `sequence * 8 + index`, the sequence from 1 up. The native side acts when the value
 * changes, so asking again for the stop last asked for still moves a sheet a drag has taken off
 * it, as long as the sequence is new. The stop the sheet settles at comes back through
 * `sheetDetentChange`.
 */
import type { NativeStackNativeProps } from 'expo-router/native-stack';

const STOP_BITS = 3;

export function sheetStopRequestNativeProps(
  index: number,
  sequence: number
): NativeStackNativeProps {
  const props: NativeStackNativeProps = {};
  return Object.assign(props, { sheetStopRequest: (sequence << STOP_BITS) | index });
}
