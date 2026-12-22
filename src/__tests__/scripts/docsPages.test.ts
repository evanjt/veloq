/**
 * Scenario: the background jobs screen, a job's page and a run's detail each show text the
 * athlete reads, and the docs have to explain them.
 *
 * Expected behaviour: one docs page proves its statements against the run detail's component and
 * the run-end sentences' locale keys, and keeps its words in English-neutral labels.
 */
import { readPages } from '../../../scripts/lib/docsLabels';

const ROOT = `${__dirname}/../../..`;

describe('the background jobs docs page', () => {
  const page = readPages(ROOT).find(
    (candidate) =>
      candidate.path.startsWith('site/src/content/docs/data/') &&
      candidate.body.includes('src/features/settings/components/JobRunDetail.tsx') &&
      candidate.body.includes('backgroundJobs.run.end')
  );

  it('exists, with proofs in the run detail and the run-end keys', () => {
    expect(page).toBeDefined();
  });

  it('shows a job page and a run detail as walks, and says activities, never rides', () => {
    expect(page?.body).toMatch(/\{\{walk background-job-page\}\}/);
    expect(page?.body).toMatch(/\{\{walk background-job-run\}\}/);
    expect(page?.body.toLowerCase()).not.toMatch(/\brides?\b/);
  });
});

describe('the lost-phone docs page', () => {
  const pages = readPages(ROOT);
  const page = pages.find(
    (candidate) =>
      candidate.path === 'site/src/content/docs/backup-and-privacy/if-your-phone-is-lost.md'
  );
  const topic = pages.find(
    (candidate) => candidate.path === 'site/src/content/docs/backup-and-privacy/index.md'
  );

  vaultIt('exists, and the backup topic links to it', () => {
    expect(page).toBeDefined();
    expect(topic?.body).toMatch(/\]\(if-your-phone-is-lost\/\)/);
  });
});
