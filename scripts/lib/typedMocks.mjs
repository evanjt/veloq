// The mocked reads that have a typed factory. A test that replaces one of these modules builds
// what it returns through the factory, so a field added to the real type fails the type check
// where the field is added, and not at runtime in every suite whose literal lacks it.
export const TYPED_MOCKS = [
  {
    module: '@/features/settings/hooks/exportIndex',
    mocked: 'useExportRecordBackup',
    factory: 'exportRecordBackupResult',
  },
  {
    module: '@/features/activity/hooks/useActivityDetailData',
    mocked: 'useActivityDetailData',
    factory: 'activityDetailBundle',
  },
  {
    module: '@/shared/native/engine',
    mocked: 'getActivityDetailData',
    factory: 'ffiActivityDetailData',
  },
];

// The factories, and the tooling tests whose fixtures are mock text.
const EXEMPT_DIRS = ['src/__tests__/__shared__/', 'src/__tests__/scripts/'];

/**
 * The mocks in one test file that replace a typed read without its factory: the file mocks the
 * module, names the read, and does not import the factory from `__shared__`.
 */
export function untypedMocks(file, text) {
  if (EXEMPT_DIRS.some((dir) => file.startsWith(dir)) || !/\.test\.tsx?$/.test(file)) return [];
  const found = [];
  for (const entry of TYPED_MOCKS) {
    const mocksModule = text.includes(`jest.mock('${entry.module}'`);
    const namesRead = new RegExp(`\\b${entry.mocked}\\b`).test(text);
    const importsFactory = new RegExp(`__shared__/${entry.factory}['"]`).test(text);
    if (mocksModule && namesRead && !importsFactory) found.push(entry);
  }
  return found;
}
