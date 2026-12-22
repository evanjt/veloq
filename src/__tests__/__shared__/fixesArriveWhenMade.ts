import { useRecordingStore } from '@/features/recording/stores/RecordingStore';

/**
 * Makes the phone clock read each fix's own time as the fix is added, as it does when a receiver
 * on a correct clock hands fixes over the moment they are made. Returns the call that puts the
 * store's own `addGpsPoint` back.
 */
export function fixesArriveWhenMade(): () => void {
  const original = useRecordingStore.getState().addGpsPoint;
  useRecordingStore.setState({
    addGpsPoint: (point, options) => {
      const clock = Date.now;
      Date.now = () => point.timestamp;
      try {
        original(point, options);
      } finally {
        Date.now = clock;
      }
    },
  });
  return () => useRecordingStore.setState({ addGpsPoint: original });
}
