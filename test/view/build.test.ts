import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { setImmediate } from 'node:timers/promises';
import { compileFunction } from 'node:vm';
import { test } from 'node:test';
import { transformSync } from 'esbuild';
import type * as vscode from 'vscode';
import type { BuildPlan, BuildStep, PackStep } from '../../src/mods/build/build';
import type { StepOutcome } from '../../src/platform/build';
import type { BuildTarget } from '../../src/view/build';

/** A problem as the stand-in packing log carries it: the log is these, written as JSON. */
interface LoggedProblem {
  readonly file: string;
  readonly line: number;
  readonly message: string;
}

interface Diagnostic {
  readonly message: string;
}

interface Token {
  isCancellationRequested: boolean;
  readonly listeners: (() => void)[];
}

/** One build the runner has been handed and not yet answered. */
interface Running {
  readonly plan: BuildPlan;
  readonly cancelled: () => boolean;
  readonly finish: (outcomes: StepOutcome[]) => void;
}

// The real commands, queue and reporting; only VS Code, the workspace and the runner are replaced.
// Every addon the workspace has is a mod of its own name, so ModA is addon ModA of mod ModA.
function buildHarness(addons: readonly string[]) {
  const commands = new Map<string, (...args: unknown[]) => unknown>();
  const problems = new Map<string, Diagnostic[]>();
  const tokens: Token[] = [];
  const builds: Running[] = [];
  const said: string[] = [];

  const host = {
    workspace: { isTrusted: true },
    window: {
      withProgress: (
        _options: unknown,
        task: (progress: unknown, token: unknown) => Promise<unknown>,
      ): Promise<unknown> => {
        const listeners: (() => void)[] = [];
        const token: Token = { isCancellationRequested: false, listeners };
        tokens.push(token);

        return task(
          { report() { /* Nothing reads the notification. */ } },
          {
            get isCancellationRequested() {
              return token.isCancellationRequested;
            },
            onCancellationRequested: (listener: () => void) => {
              listeners.push(listener);
              return {
                dispose() {
                  listeners.splice(listeners.indexOf(listener), 1);
                },
              };
            },
          },
        );
      },
      showWarningMessage: (message: string) => {
        said.push(message);
        return Promise.resolve(undefined);
      },
      showErrorMessage: (message: string) => {
        said.push(message);
        return Promise.resolve(undefined);
      },
      showInformationMessage: (message: string) => {
        said.push(message);
        return Promise.resolve(undefined);
      },
    },
    languages: {
      createDiagnosticCollection: () => ({
        set: (uri: vscode.Uri, diagnostics: Diagnostic[]) => {
          problems.set(uri.fsPath, diagnostics);
        },
        delete: (uri: vscode.Uri) => {
          problems.delete(uri.fsPath);
        },
        dispose() { /* The harness owns the collection. */ },
      }),
    },
    commands: {
      registerCommand: (id: string, run: (...args: unknown[]) => unknown) => {
        commands.set(id, run);
        return { dispose() { /* The harness owns the command. */ } };
      },
    },
    Disposable: { from: () => ({ dispose() { /* Nothing to undo. */ } }) },
    ProgressLocation: { Notification: 15 },
    DiagnosticSeverity: { Error: 0, Warning: 1 },
    Uri: {
      file: (fsPath: string) => ({ fsPath, toString: () => `file:///${fsPath}` }),
    },
    Position: class {
      constructor(readonly line: number, readonly character: number) {}
    },
    Range: class {
      constructor(readonly start: unknown, readonly end: unknown) {}
    },
    Diagnostic: class {
      constructor(readonly range: unknown, readonly message: string, readonly severity: number) {}
    },
  };

  const jobs = addons.map((addon) => ({ link: { name: addon, path: `P:\\${addon}` }, addon }));
  const plans = {
    jobsOf: () => jobs,
    subjectOf: (job: (typeof jobs)[number]) => job.addon,
    configOf: (job: (typeof jobs)[number]) => `C:/${job.addon}/config.cpp`,
    buildPlanOf: (wanted: typeof jobs): BuildPlan =>
      ({
        steps: wanted.map(
          (job) =>
            ({
              kind: 'pack',
              subject: job.addon,
              what: `Packing ${job.addon}`,
              command: 'pack',
              log: { path: `C:/logs/${job.addon}.log` },
            }) as unknown as PackStep,
        ),
        warnings: [],
        refusals: [],
      }),
  };
  const runner = {
    runBuild: (plan: BuildPlan, _onStep: unknown, cancelled: () => boolean) =>
      new Promise<StepOutcome[]>((finish) => {
        builds.push({ plan, cancelled, finish });
      }),
  };
  const packingLog = {
    problemsOf: (log: string): LoggedProblem[] =>
      log === '' ? [] : (JSON.parse(log) as LoggedProblem[]),
    fileOf: (file: string) => file,
  };

  const stubs = new Map<string, unknown>([
    ['vscode', host],
    ['../mods/build/build', plans],
    ['../mods/build/packingLog', packingLog],
    ['../mods/workDrive', { isUnlinked: () => false }],
    ['../platform/build', runner],
    ['../platform/machine', { readMachineSettings: () => Promise.resolve({}) }],
    [
      '../platform/workDrive',
      {
        readWorkDrive: () => Promise.resolve({ letter: 'P:' }),
        readLinks: () => Promise.resolve([]),
      },
    ],
    [
      '../platform/workspace',
      { findMods: () => Promise.resolve({}), ownedOf: () => [], prefixesOf: () => [] },
    ],
    ['./workDrive', { WORK_DRIVE_COMMAND: { mount: 'mount', link: 'link' } }],
  ]);

  const nodeRequire: (id: string) => unknown = createRequire(path.resolve('package.json'));
  const cache = new Map<string, Record<string, unknown>>();
  const load = (filename: string): Record<string, unknown> => {
    const cached = cache.get(filename);
    if (cached !== undefined) return cached;
    const module = { exports: {} as Record<string, unknown> };
    cache.set(filename, module.exports);
    const { code } = transformSync(readFileSync(filename, 'utf8'), { loader: 'ts', format: 'cjs' });
    const requireModule = (id: string): unknown =>
      stubs.has(id)
        ? stubs.get(id)
        : id.startsWith('.')
          ? load(path.resolve(path.dirname(filename), id + '.ts'))
          : nodeRequire(id);
    const execute = compileFunction(code, ['require', 'module', 'exports']) as (
      requireModule: (id: string) => unknown,
      module: { exports: Record<string, unknown> },
      exports: Record<string, unknown>,
    ) => void;
    execute(requireModule, module, module.exports);
    cache.set(filename, module.exports);
    return module.exports;
  };

  const register = load(path.resolve('src/view/build.ts')).registerBuildCommands as (
    log: unknown,
  ) => unknown;
  register({ info() { /* Not asserted. */ }, warn() { /* Not asserted. */ }, error() { /* Not asserted. */ } });

  const command = (id: string) => {
    const run = commands.get(id);
    assert.ok(run !== undefined, id);
    return run;
  };

  return {
    builds,
    problems,
    said,
    press: (addon: string) => {
      void command('enfusion.build')({ mod: addon, addon } satisfies BuildTarget);
    },
    pressAll: () => {
      void command('enfusion.build.all')();
    },
    cancel: () => {
      const token = tokens[tokens.length - 1];
      assert.ok(token !== undefined);
      token.isCancellationRequested = true;
      for (const listener of [...token.listeners]) {
        listener();
      }
    },
  };
}

/** Lets every promise the commands are waiting on settle. */
async function settle(): Promise<void> {
  for (let turn = 0; turn < 20; turn += 1) {
    await setImmediate();
  }
}

function subjectsOf(plan: BuildPlan): string[] {
  return plan.steps.map((step) => step.subject);
}

function packed(
  plan: BuildPlan,
  state: StepOutcome['state'],
  problems: Record<string, readonly LoggedProblem[]> = {},
): StepOutcome[] {
  return plan.steps.map((step: BuildStep) => {
    const found = problems[step.subject];

    return {
      step,
      state,
      log: found === undefined ? '' : JSON.stringify(found),
      failure: state === 'failed' ? `${step.subject} was not built.` : undefined,
    };
  });
}

test('a build pressed after a cancel runs once the cancelled builder has finished', async () => {
  const harness = buildHarness(['ModA', 'ModB']);

  harness.press('ModA');
  await settle();
  const first = harness.builds[0];
  assert.ok(first !== undefined);

  // The builder is not stopped by a cancel: the build it was running goes on to its end.
  harness.cancel();
  harness.press('ModB');
  await settle();
  assert.equal(harness.builds.length, 1);

  first.finish(packed(first.plan, 'done'));
  await settle();

  const second = harness.builds[1];
  assert.ok(second !== undefined, 'the press after the cancel was dropped');
  assert.deepEqual(subjectsOf(second.plan), ['ModB']);
  assert.equal(second.cancelled(), false);
  assert.deepEqual(harness.said, ['Build cancelled after ModA.']);

  second.finish(packed(second.plan, 'done'));
  await settle();
  assert.deepEqual(harness.said, ['Build cancelled after ModA.', 'Built ModB.']);
});

test('a cancel still takes the builds that were waiting when it was pressed', async () => {
  const harness = buildHarness(['ModA', 'ModB']);

  harness.press('ModA');
  await settle();
  harness.press('ModB');
  harness.cancel();

  const first = harness.builds[0];
  assert.ok(first !== undefined);
  first.finish(packed(first.plan, 'done'));
  await settle();

  assert.equal(harness.builds.length, 1);
  assert.deepEqual(harness.said, ['Build cancelled after ModA. 1 queued build(s) dropped with it.']);
});

test('an addon a cancel kept from packing leaves its marks in Problems', async () => {
  const harness = buildHarness(['ModA']);
  const broken = { file: 'C:/ModA/script.c', line: 3, message: 'Undefined variable' };

  harness.press('ModA');
  await settle();
  const first = harness.builds[0];
  assert.ok(first !== undefined);
  first.finish(packed(first.plan, 'failed', { ModA: [broken] }));
  await settle();
  assert.deepEqual(messagesOf(harness.problems), { 'C:/ModA/script.c': ['Undefined variable'] });

  // Cancelled before the builder started: the pack is skipped and has said nothing new.
  harness.press('ModA');
  await settle();
  const second = harness.builds[1];
  assert.ok(second !== undefined);
  harness.cancel();
  second.finish(packed(second.plan, 'skipped'));
  await settle();

  assert.deepEqual(messagesOf(harness.problems), { 'C:/ModA/script.c': ['Undefined variable'] });
});

test('two addons with problems in one file both keep their marks on it', async () => {
  const harness = buildHarness(['ModA', 'ModB']);
  const shared = 'C:/Shared/macros.h';

  harness.pressAll();
  await settle();
  const first = harness.builds[0];
  assert.ok(first !== undefined);
  first.finish(
    packed(first.plan, 'failed', {
      ModA: [{ file: shared, line: 1, message: 'ModA cannot read it' }],
      ModB: [{ file: shared, line: 2, message: 'ModB cannot read it' }],
    }),
  );
  await settle();
  assert.deepEqual(messagesOf(harness.problems), {
    [shared]: ['ModA cannot read it', 'ModB cannot read it'],
  });

  // A rebuild of one of them takes off its own mark and leaves the other's.
  harness.press('ModA');
  await settle();
  const second = harness.builds[1];
  assert.ok(second !== undefined);
  second.finish(packed(second.plan, 'done'));
  await settle();

  assert.deepEqual(messagesOf(harness.problems), { [shared]: ['ModB cannot read it'] });
});

function messagesOf(problems: ReadonlyMap<string, readonly Diagnostic[]>): Record<string, string[]> {
  return Object.fromEntries(
    [...problems].map(([file, diagnostics]) => [file, diagnostics.map((found) => found.message)]),
  );
}
