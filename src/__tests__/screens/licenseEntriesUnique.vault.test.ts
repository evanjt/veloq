/**
 * Scenario: the Licences screen listed one crate twice in the same section, so
 * its row rendered twice.
 *
 * Expected behaviour: each section of the licence data names each entry once.
 */

import { LICENSE_DATA } from '@/app/licenses';

describe('the licence data', () => {
  it.each(LICENSE_DATA.map((section) => [section.title, section] as const))(
    '%s names each entry once',
    (_title, section) => {
      const names = section.entries.map((entry) => entry.name);
      expect(new Set(names).size).toBe(names.length);
    }
  );
});
