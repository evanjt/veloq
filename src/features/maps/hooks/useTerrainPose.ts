import { useEffect, useState } from 'react';
import { activities } from 'veloqrs';

import type { TerrainPose } from '@/features/maps/lib/cameraAngle';
import type { TerrainPoseWindowClass } from '@/shared/app/screenHeaders';
import { debug } from '@/shared/debug/debug';

const log = debug.create('TerrainPose');

/**
 * How long the activity's map waits for the engine's answer before it opens at the request angle.
 * The map opens flat while it waits, so the wait is short, and an answer that comes later is not
 * taken: the map never turns after it opened.
 */
export const TERRAIN_POSE_PAGE_WAIT_MS = 1500;

/** The key an activity's angle is held under: each window class has its own. */
const keyOf = (activityId: string, windowClass: TerrainPoseWindowClass) =>
  `${windowClass}:${activityId}`;

/**
 * The angles the engine answered in this session, by activity and window class. A none is not
 * held: the engine backs off a failed attempt itself, so a later mount asks again and is
 * answered at once.
 */
const held = new Map<string, TerrainPose>();

/** The asks in flight, by activity and class, so a card and its page ask the engine once. */
const asking = new Map<string, Promise<TerrainPose | null>>();

function askEngine(
  activityId: string,
  windowClass: TerrainPoseWindowClass
): Promise<TerrainPose | null> {
  const key = keyOf(activityId, windowClass);
  const inFlight = asking.get(key);
  if (inFlight) return inFlight;
  const ask = activities
    .resolveTerrainPose(activityId, windowClass)
    .then(
      (answer): TerrainPose | null => {
        if (!answer) return null;
        const pose = { bearing: answer.bearing, pitch: answer.pitch };
        held.set(key, pose);
        return pose;
      },
      (error: unknown): null => {
        log.warn(`no 3D angle for ${activityId}: ${String(error)}`);
        return null;
      }
    )
    .finally(() => asking.delete(key));
  asking.set(key, ask);
  return ask;
}

/** Forgets every answer held, so a test starts each case from a new session. */
export function forgetTerrainPoses(): void {
  held.clear();
  asking.clear();
}

interface TerrainPoseInput {
  /** The window class the picture is drawn in, which the angle is chosen for. */
  windowClass: TerrainPoseWindowClass;
  /**
   * The angle the engine's read of the activity carries for that class, absent when none is
   * stored.
   */
  stored: TerrainPose | null | undefined;
  /**
   * The activity is about to be drawn in 3D at an angle the engine chooses: its verdict is 3D,
   * no camera is saved, and the picture is not drawn yet. Only then is the engine asked, so a
   * flat activity reads no elevation tile and runs no search.
   */
  wanted: boolean;
  /** How long to wait for an answer before settling on none. Absent, it waits for the answer. */
  waitMs?: number | undefined;
}

export interface TerrainPoseState {
  /** The angle to draw at, or null to draw at the request angle. */
  pose: TerrainPose | null;
  /** The angle is decided. Until it is, a picture that would be drawn at it waits. */
  settled: boolean;
}

/**
 * The one 3D angle the engine keeps for an activity in a window class, as the card and the
 * activity's map read it.
 * A stored angle is taken as it is. With none, the engine is asked once for the session and the
 * answer is held. Once an answer or the wait has settled the angle, it is kept for as long as the
 * reader is mounted on the activity, so a picture changes angle at most once.
 */
export function useTerrainPose(
  activityId: string,
  { windowClass, stored, wanted, waitMs }: TerrainPoseInput
): TerrainPoseState {
  const key = keyOf(activityId, windowClass);
  const [kept, setKept] = useState<{ key: string; pose: TerrainPose | null } | null>(null);
  const keptHere = kept?.key === key ? kept : null;
  const storedPose = stored ?? null;
  const heldPose = held.get(key) ?? null;
  const ask = wanted && !keptHere && !storedPose && !heldPose;

  useEffect(() => {
    if (!ask) return undefined;
    let open = true;
    const settle = (pose: TerrainPose | null) => {
      if (!open) return;
      open = false;
      setKept({ key, pose });
    };
    void askEngine(activityId, windowClass).then(settle);
    const timer = waitMs === undefined ? null : setTimeout(() => settle(null), waitMs);
    return () => {
      open = false;
      if (timer !== null) clearTimeout(timer);
    };
  }, [ask, key, activityId, windowClass, waitMs]);

  if (keptHere) return { pose: keptHere.pose, settled: true };
  if (storedPose) return { pose: storedPose, settled: true };
  if (heldPose) return { pose: heldPose, settled: true };
  return { pose: null, settled: !wanted };
}
