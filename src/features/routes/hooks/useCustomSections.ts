/**
 * Custom section conversion and commands. The sections a screen shows arrive
 * in its own engine read; this file turns them into the app's shape and runs
 * the create, delete and rename commands.
 */

import { useCallback, useMemo } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { SectionRenameError } from '../lib/sectionRenameFailure';
import { decodeCoords, sections as sectionsNs } from 'veloqrs';
import type { Section as NativeSection } from 'veloqrs';
import { queryKeys } from '@/shared/query/queryKeys';
import type { Section } from '@/types';
import { debug } from '@/shared/debug/debug';
import { shortCoordsFromNative } from '@/shared/ffi/shortPoints';

const log = debug.create('CustomSections');

interface UseCustomSectionsOptions {
  /** Custom sections a caller already read, in the order the engine gave them. */
  preComputedSections?: NativeSection[] | undefined;
}

interface UseCustomSectionsResult {
  /** Custom sections, in the order the caller's engine read gave them */
  sections: Section[];
  /** Create a new section */
  createSection: (params: CreateSectionParams) => Promise<Section>;
  /** Delete a section */
  removeSection: (sectionId: string) => Promise<void>;
  /** Rename a section */
  renameSection: (sectionId: string, name: string) => Promise<void>;
}

export interface CreateSectionParams {
  /** Start index in source activity */
  startIndex: number;
  /** End index in source activity */
  endIndex: number;
  /** Activity this section was created from */
  sourceActivityId: string;
  /** Sport type */
  sportType: string;
  /** Optional custom name (auto-generated if not provided) */
  name?: string;
}

/** Engine sections in the app's shape: decoded polyline, custom type, created stamp. */
function toAppSections(sections: NativeSection[]): Section[] {
  return sections.map((s) => ({
    ...s,
    polyline: shortCoordsFromNative(decodeCoords(s.encodedPolyline)),
    sectionType: 'custom' as const,
    createdAt: s.createdAt || new Date().toISOString(),
  })) as Section[];
}

type SectionCommands = Pick<
  UseCustomSectionsResult,
  'createSection' | 'removeSection' | 'renameSection'
>;

/**
 * The custom section commands without the list read. A caller that only
 * creates, deletes or renames takes no engine read on mount, so a screen whose
 * own read already carries its sections stays one read.
 */
export function useSectionCommands(): SectionCommands {
  const queryClient = useQueryClient();

  // Invalidate queries after mutations
  const invalidate = useCallback(async () => {
    await queryClient.invalidateQueries({ queryKey: queryKeys.sections.all });
  }, [queryClient]);

  // Create a new section
  const createSection = useCallback(
    async (params: CreateSectionParams): Promise<Section> => {
      // No name leaves the section unnamed, shown under the number the engine
      // gives it.
      const name = params.name?.trim() ? params.name : undefined;

      // Create section via unified FFI
      const sectionId = await sectionsNs.createSectionFromIndices(
        params.sourceActivityId,
        params.startIndex,
        params.endIndex,
        params.sportType,
        name
      );

      if (!sectionId) {
        throw new Error('Failed to create section');
      }

      // Get the created section
      const section = sectionsNs.getSectionById(sectionId);
      if (!section) {
        throw new Error('Section created but could not be retrieved');
      }

      const result = {
        ...section,
        polyline: shortCoordsFromNative(decodeCoords(section.encodedPolyline)),
        sectionType: 'custom' as const,
        createdAt: section.createdAt || new Date().toISOString(),
        activityPortions: section.activityPortions?.map((p) => ({
          ...p,
          direction: (p.direction === 'reverse' ? 'reverse' : 'same') as 'same' | 'reverse',
        })),
      } as Section;

      if (__DEV__) {
        log.log(
          `[useCustomSections] Created section ${result.id} (${result.polyline.length} points, ${result.distanceMeters.toFixed(0)}m)`
        );
      }

      await invalidate();
      return result;
    },
    [invalidate]
  );

  // Delete a section
  const removeSection = useCallback(
    async (sectionId: string): Promise<void> => {
      const deleted = sectionsNs.deleteSection(sectionId);
      if (!deleted) {
        throw new Error(`Failed to delete section ${sectionId}`);
      }

      await invalidate();
    },
    [invalidate]
  );

  // Rename a section
  const renameSection = useCallback(
    async (sectionId: string, name: string): Promise<void> => {
      const outcome = sectionsNs.setSectionName(sectionId, name);
      if (outcome !== 'saved') {
        throw new SectionRenameError(`Failed to rename section ${sectionId}`, outcome);
      }
      await invalidate();
    },
    [invalidate]
  );

  return useMemo(
    () => ({ createSection, removeSection, renameSection }),
    [createSection, removeSection, renameSection]
  );
}

/**
 * Hook for managing custom sections with React Query caching.
 * Uses Rust engine unified sections table.
 */
export function useCustomSections(options: UseCustomSectionsOptions = {}): UseCustomSectionsResult {
  const { preComputedSections } = options;
  const commands = useSectionCommands();

  // The engine's read already holds the order (newest first, from the query
  // that built it), so the conversion keeps it as given.
  const sections = useMemo(
    () => (preComputedSections ? toAppSections(preComputedSections) : []),
    [preComputedSections]
  );

  return { sections, ...commands };
}
