/**
 * Scenario: a UniFFI export takes an argument named after a C++ keyword. The
 * Rust compiles and the TypeScript type checks, then the Android build fails
 * inside CMake because the C++ codegen copies argument names verbatim.
 *
 * Expected behaviour: the test run refuses the name and says which export and
 * which argument, so the failure costs a test rather than a full Android build.
 */
import { findCppKeywordParams } from '../../../scripts/lib/cppKeywords';
import { extractFfiExports, extractTraitMethods } from '../../../scripts/lib/ffiExports';

describe('C++ keyword parameter names', () => {
  it('names no argument of the real FFI surface after a keyword', () => {
    expect(findCppKeywordParams(extractFfiExports())).toEqual([]);
  });

  it('names no argument of a callback trait method after a keyword', () => {
    expect(extractTraitMethods().length).toBeGreaterThan(0);
    expect(findCppKeywordParams(extractTraitMethods())).toEqual([]);
  });
});
