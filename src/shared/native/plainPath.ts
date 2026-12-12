/**
 * The plain filesystem path a native call takes: a `file://` URI with its scheme
 * removed, and any other string as it is. Native file APIs read their argument
 * as a path, so a URI handed through names a relative directory of that name.
 */
export function plainPath(path: string): string {
  return path.startsWith('file://') ? path.slice('file://'.length) : path;
}
