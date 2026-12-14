import type { ReactNode } from 'react';
import { useGarminAccountShown } from '../lib/experimental';

interface Props {
  children: ReactNode;
  /** What renders in its place when the library shows no Garmin account. */
  fallback?: ReactNode;
}

/** Mounts its children only where the Garmin account shows, so nothing of it renders elsewhere. */
export function GarminAccountOnly({ children, fallback = null }: Props) {
  return <>{useGarminAccountShown() ? children : fallback}</>;
}
