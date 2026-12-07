import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { CopyStep, PackStep, TidyStep } from '../../src/mods/build/build';
import { runBuild } from '../../src/platform/build';

/**
 * A built mod left by builds before this one: the pbo of an addon since renamed, with its
 * signature, beside the pbo the mod still packs into, and the keys of two signings.
 */
test('a tidy takes out the pbo no addon packs into any more, and the keys nothing is signed by', async () => {
  const folder = await scratch();
  const addons = join(folder, 'Addons');
  const keys = join(folder, 'Keys');
  await mkdir(addons);
  await mkdir(keys);
  for (const name of ['Scripts.pbo', 'Scripts.pbo.new.key.bisign', 'Old.pbo', 'Old.pbo.old.bisign', 'notes.txt']) {
    await writeFile(join(addons, name), '');
  }
  for (const name of ['new.key.bikey', 'old.bikey', 'readme.txt']) {
    await writeFile(join(keys, name), '');
  }

  const step: TidyStep = { kind: 'tidy', subject: 'ModA', what: 'Tidying @ModA', addons, packs: ['scripts'], keys };
  const [outcome] = await runBuild({ steps: [step], refusals: [], warnings: [] }, () => undefined, () => false);

  assert.equal(outcome?.state, 'done');
  assert.deepEqual((await readdir(addons)).sort(), ['Scripts.pbo', 'Scripts.pbo.new.key.bisign', 'notes.txt']);
  assert.deepEqual((await readdir(keys)).sort(), ['new.key.bikey', 'readme.txt']);
  assert.deepEqual([...(outcome?.removed ?? [])].sort(), [
    join(addons, 'Old.pbo'),
    join(addons, 'Old.pbo.old.bisign'),
    join(keys, 'old.bikey'),
  ]);

  await rm(folder, { recursive: true, force: true });
});

/** The pbo are signed all the same, and a server checking them needs the key: it is said. */
test('a public key that is not there is skipped and said, and a root file that is not there is only skipped', async () => {
  const folder = await scratch();
  const key: CopyStep = {
    kind: 'copy',
    subject: 'ModA',
    what: 'Copying mykey.bikey',
    from: join(folder, 'mykey.bikey'),
    to: join(folder, 'Keys', 'mykey.bikey'),
    whenMissing: 'No public key.',
  };
  const root: CopyStep = { ...key, what: 'Copying mod.cpp', whenMissing: undefined };

  const [keyOutcome, rootOutcome] = await runBuild(
    { steps: [key, root], refusals: [], warnings: [] },
    () => undefined,
    () => false,
  );

  assert.equal(keyOutcome?.state, 'skipped');
  assert.equal(keyOutcome.notice, 'No public key.');
  assert.equal(rootOutcome?.state, 'skipped');
  assert.equal(rootOutcome.notice, undefined);

  await rm(folder, { recursive: true, force: true });
});

/**
 * AddonBuilder moves its log aside at the first write of a day, and the new log can be longer than
 * the old one by the end of the run: read from the old length, the start of the run — its errors
 * among it — was lost.
 */
test('a log rolled over during the run is read whole, however long the new one is', async () => {
  const folder = await scratch();
  const log = join(folder, 'builder.rpt');
  const said = 'File P:\\ModA\\config.cpp, line 2: Undefined base class\n';
  await writeFile(log, 'old\n');

  const builder = await script(
    folder,
    `const fs = require('node:fs');
fs.renameSync(${JSON.stringify(log)}, ${JSON.stringify(`${log}.old`)});
fs.writeFileSync(${JSON.stringify(log)}, ${JSON.stringify(said)});`,
  );
  const step = pack(folder, builder, { log: { path: log, appends: true }, attempts: 1 });

  const [outcome] = await runBuild({ steps: [step], refusals: [], warnings: [] }, () => undefined, () => false);

  assert.equal(outcome?.state, 'failed');
  assert.equal(outcome.log, said);

  await rm(folder, { recursive: true, force: true });
});

/** What the builder appended to a log it did not roll is all that is this run's. */
test('a log appended to is read from where it stood before the run', async () => {
  const folder = await scratch();
  const log = join(folder, 'builder.rpt');
  await writeFile(log, 'an earlier run\n');

  const builder = await script(folder, `require('node:fs').appendFileSync(${JSON.stringify(log)}, 'this run\\n');`);
  const step = pack(folder, builder, { log: { path: log, appends: true }, attempts: 1 });

  const [outcome] = await runBuild({ steps: [step], refusals: [], warnings: [] }, () => undefined, () => false);

  assert.equal(outcome?.log, 'this run\n');

  await rm(folder, { recursive: true, force: true });
});

/**
 * An old pbo the game still has open cannot be taken off, and that is the case the second attempt
 * and the pause before it are for: taken off before the attempts rather than by each, it failed the
 * build at once. Stood in for here by a folder where the pbo goes, which is gone by the second go.
 */
test('an old pbo that cannot be taken off is tried again after the pause, and then built', async () => {
  const folder = await scratch();
  const pbo = join(folder, 'Addons', 'ModA.pbo');
  await mkdir(join(pbo, 'held'), { recursive: true });

  const builder = await script(folder, `require('node:fs').writeFileSync(${JSON.stringify(pbo)}, 'packed');`);
  const step = pack(folder, builder, { stale: [pbo], pbo, pauseMs: 400 });

  setTimeout(() => {
    void rm(pbo, { recursive: true, force: true });
  }, 100);
  const [outcome] = await runBuild({ steps: [step], refusals: [], warnings: [] }, () => undefined, () => false);

  assert.equal(outcome?.state, 'done', outcome?.failure);

  await rm(folder, { recursive: true, force: true });
});

/** Never let go of, it is named as what stopped the build, and the builder is not run into it. */
test('an old pbo that is never let go of fails the build as itself, with the builder never run', async () => {
  const folder = await scratch();
  const pbo = join(folder, 'Addons', 'ModA.pbo');
  const ran = join(folder, 'ran');
  await mkdir(join(pbo, 'held'), { recursive: true });

  const builder = await script(folder, `require('node:fs').writeFileSync(${JSON.stringify(ran)}, '');`);
  const step = pack(folder, builder, { stale: [pbo], pbo, pauseMs: 10 });

  const [outcome] = await runBuild({ steps: [step], refusals: [], warnings: [] }, () => undefined, () => false);

  assert.equal(outcome?.state, 'failed');
  assert.match(outcome.failure ?? '', /the old pbo could not be taken off/);
  assert.ok(!(await readdir(folder)).includes('ran'));

  await rm(folder, { recursive: true, force: true });
});

async function scratch(): Promise<string> {
  return mkdtemp(join(tmpdir(), 'enfusion-build-test-'));
}

/** A builder that does what the script says, started the way the builder is: as a command line. */
async function script(folder: string, source: string): Promise<string> {
  const path = join(folder, 'builder.cjs');
  await writeFile(path, source);

  return `"${process.execPath}" "${path}"`;
}

function pack(folder: string, command: string, over: Partial<PackStep> = {}): PackStep {
  return {
    kind: 'pack',
    subject: 'ModA',
    what: 'Packing ModA',
    folders: [join(folder, 'Addons')],
    files: [],
    stale: [],
    command,
    pbo: join(folder, 'Addons', 'ModA.pbo'),
    log: { path: join(folder, 'ModA.packing.log'), appends: false },
    attempts: 2,
    pauseMs: 10,
    ...over,
  };
}
