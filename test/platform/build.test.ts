import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { CopyStep, TidyStep } from '../../src/mods/build/build';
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

async function scratch(): Promise<string> {
  return mkdtemp(join(tmpdir(), 'enfusion-build-test-'));
}
