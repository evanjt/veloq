import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const yaml = require('js-yaml') as { load: (source: string) => unknown };

const ROOT = join(__dirname, '../../..');

export type WorkflowStep = {
  name?: string;
  id?: string;
  uses?: string;
  if?: string;
  run?: string;
  env?: Record<string, string>;
  with?: Record<string, string>;
};

export type WorkflowJob = {
  needs?: string | string[];
  steps?: WorkflowStep[];
  with?: Record<string, string>;
};

export type Workflow = {
  on?: Record<string, unknown>;
  jobs: Record<string, WorkflowJob>;
};

/** Parses `.github/workflows/<name>.yml` from the repository. */
export function loadWorkflow(name: string): Workflow {
  return yaml.load(
    readFileSync(join(ROOT, '.github/workflows', `${name}.yml`), 'utf8')
  ) as Workflow;
}

/** The `run` script of every step in a job that has one. */
export function scriptsOf(job: WorkflowJob): string[] {
  return (job.steps ?? []).flatMap((step) => (step.run ? [step.run] : []));
}
