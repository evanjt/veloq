import type { DetectionParamKey } from './detectionParams';
import type { GroupingParamKey } from './groupingParams';
import type { EditorUnit } from './paramUnits';

export type ParamEditorSheetInput = {
  /** The parameter's name alone: the sheet's title and its field's accessible name. */
  name: string;
  initial: string;
  unit: EditorUnit | null;
} & ({ kind: 'param'; key: DetectionParamKey } | { kind: 'grouping'; key: GroupingParamKey });
