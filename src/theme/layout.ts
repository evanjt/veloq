import { layout as scale } from './spacing';
import { minTapTarget } from './tapTarget';

/**
 * The layout scale plus the one value that needs the platform.
 *
 * `spacing.ts` stays free of `react-native` so the widget codegen can read it
 * outside the RN runtime, and every call site still reads one `layout`.
 */
export const layout = { ...scale, minTapTarget } as const;

/**
 * The top corner radius of a sheet. Android is given it; iOS draws its own corners, which this
 * stands for where something has to keep clear of them.
 */
export const SHEET_CORNER_RADIUS = layout.borderRadiusXxl;
