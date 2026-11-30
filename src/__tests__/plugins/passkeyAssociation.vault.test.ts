/**
 * Scenario: a passkey for veloq.fit is created only when the platform can
 * check the app against the site. Android reads `assetlinks.json` and iOS reads
 * `apple-app-site-association`, both served from `docs/.well-known`, which the
 * Pages deploy uploads as committed. A renamed application id, a fingerprint
 * with a stray character or a missing relation makes the platform refuse every
 * passkey, and nothing in the build reports it.
 *
 * Expected behaviour: both files exist and parse; the application ids they
 * name are the ones scripts/lib/app-identity.js selects; each Android statement
 * grants login credentials and carries a well-formed SHA-256 fingerprint; the
 * iOS file lists both app ids under the signing team.
 */

import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const { IDENTITIES } = require('../../../scripts/lib/app-identity.js') as {
  IDENTITIES: Record<string, { appId: string }>;
};

const WELL_KNOWN = resolve(__dirname, '../../../docs/.well-known');
const GET_LOGIN_CREDS = 'delegate_permission/common.get_login_creds';
const FINGERPRINT = /^[0-9A-F]{2}(:[0-9A-F]{2}){31}$/;
const TEAM_ID = '2YFGZ5STW8';

const KNOWN_APP_IDS = Object.values(IDENTITIES).map((identity) => identity.appId);

interface AssetStatement {
  relation: string[];
  target: {
    namespace: string;
    package_name?: string;
    sha256_cert_fingerprints?: string[];
  };
}

function readStatements(): AssetStatement[] {
  return JSON.parse(readFileSync(resolve(WELL_KNOWN, 'assetlinks.json'), 'utf8'));
}

describe('the passkey association files', () => {
  it('are both served from docs/.well-known', () => {
    expect(existsSync(resolve(WELL_KNOWN, 'assetlinks.json'))).toBe(true);
    expect(existsSync(resolve(WELL_KNOWN, 'apple-app-site-association'))).toBe(true);
  });

  describe('assetlinks.json', () => {
    it('is a list of statements that each grant login credentials to an Android app', () => {
      const statements = readStatements();
      expect(Array.isArray(statements)).toBe(true);
      expect(statements.length).toBeGreaterThan(0);
      for (const statement of statements) {
        expect(statement.relation).toContain(GET_LOGIN_CREDS);
        expect(statement.target.namespace).toBe('android_app');
      }
    });

    it('names only application ids the build selects', () => {
      for (const statement of readStatements()) {
        expect(KNOWN_APP_IDS).toContain(statement.target.package_name);
      }
    });

    it('carries a well-formed SHA-256 fingerprint in every statement', () => {
      for (const statement of readStatements()) {
        const fingerprints = statement.target.sha256_cert_fingerprints ?? [];
        expect(fingerprints.length).toBeGreaterThan(0);
        for (const fingerprint of fingerprints) {
          expect(fingerprint).toMatch(FINGERPRINT);
        }
      }
    });

    it('has a statement for the Dev application id', () => {
      const packages = readStatements().map((statement) => statement.target.package_name);
      expect(packages).toContain(IDENTITIES.dev.appId);
    });

    it.todo(
      'has a statement for the production application id once its Play app-signing fingerprint is in the file'
    );
  });

  describe('apple-app-site-association', () => {
    it('lists both app ids under the signing team and no others', () => {
      const aasa = JSON.parse(
        readFileSync(resolve(WELL_KNOWN, 'apple-app-site-association'), 'utf8')
      ) as { webcredentials?: { apps?: string[] } };
      expect([...(aasa.webcredentials?.apps ?? [])].sort()).toEqual(
        KNOWN_APP_IDS.map((appId) => `${TEAM_ID}.${appId}`).sort()
      );
    });
  });
});
