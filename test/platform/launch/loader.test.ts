import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { MachineSettings } from '../../../src/mods/machine';
import {
  type LoaderLedgerClock,
  LOADER_GRACE_MS,
  layLoader,
  putLoader,
  readLaidLoaders,
  readLoaderFact,
  takeOffLoader,
} from '../../../src/platform/launch/loader';

const WINDOWS_ONLY = { skip: process.platform !== 'win32' && 'where the loader goes is a Windows path' };

/** A game folder with the diag executable in it, and a loader kept outside it. */
interface Machine {
  readonly folder: string;
  readonly settings: MachineSettings;
  /** Where a Grafted launch lays the loader. */
  readonly laid: string;
}

async function machine(): Promise<Machine> {
  const folder = await mkdtemp(join(tmpdir(), 'enfusion-loader-test-'));
  const game = join(folder, 'DayZ');
  const loader = join(folder, 'Loader', 'loader.dll');

  await mkdir(game, { recursive: true });
  await mkdir(join(folder, 'Loader'), { recursive: true });
  await writeFile(join(game, 'DayZDiag_x64.exe'), 'diag');
  await writeFile(loader, 'the loader');

  return { folder, settings: settings(game, loader), laid: join(game, 'loader.dll') };
}

test('what sits where the loader goes is nothing, the loader, or somebody else’s', WINDOWS_ONLY, async () => {
  const at = await machine();

  try {
    assert.equal(await readLoaderFact(at.settings, false), 'none');

    await writeFile(at.laid, 'the loader');
    assert.equal(await readLoaderFact(at.settings, false), 'loader');

    await writeFile(at.laid, 'another proxy');
    assert.equal(await readLoaderFact(at.settings, false), 'other');

    // A loader that cannot be read vouches for nothing that is there.
    assert.equal(
      await readLoaderFact({ ...at.settings, loader: join(at.folder, 'Gone', 'loader.dll') }, false),
      'other',
    );
    assert.equal(await readLoaderFact({ ...at.settings, loader: '' }, false), 'none');
  } finally {
    await rm(at.folder, { recursive: true, force: true });
  }
});

test('the loader is laid beside the game and taken off again', async () => {
  const at = await machine();

  try {
    await putLoader({ from: at.settings.loader, to: at.laid });
    assert.equal(await readFile(at.laid, 'utf8'), 'the loader');

    // Laying it over itself is no failure, and taking it off twice is not either.
    await putLoader({ from: at.settings.loader, to: at.laid });
    await takeOffLoader(at.laid);
    await takeOffLoader(at.laid);

    await assert.rejects(stat(at.laid), { code: 'ENOENT' });
    assert.equal(await readFile(at.settings.loader, 'utf8'), 'the loader');
  } finally {
    await rm(at.folder, { recursive: true, force: true });
  }
});

/** Another editor window, still up: any process that is not this one and is running. */
const OTHER_WINDOW = process.ppid;

/** A clock that says what the test needs said, about the time and about which windows are up. */
function clock(now: number, up: readonly number[] = [process.pid, OTHER_WINDOW]): LoaderLedgerClock {
  return { now: () => now, alive: (pid) => up.includes(pid) };
}

test('a laid loader is known by its recorded bytes after the setting no longer names them', async () => {
  const at = await machine();
  const ledger = join(at.folder, 'Ledger');

  try {
    const lease = await layLoader({ from: at.settings.loader, to: at.laid }, ledger, clock(0));

    // Rebuilt: the setting's bytes are no longer what was laid, and the record still knows it.
    await writeFile(at.settings.loader, 'the loader, rebuilt');
    assert.equal(await readLoaderFact(at.settings, false), 'other');
    assert.deepEqual(await readLaidLoaders(ledger, clock(0)), [{ path: at.laid, starting: false }]);

    await lease.release();
    await assert.rejects(stat(at.laid), { code: 'ENOENT' });
    assert.deepEqual(await readLaidLoaders(ledger, clock(0)), []);
  } finally {
    await rm(at.folder, { recursive: true, force: true });
  }
});

test('a record whose loader is gone or was replaced is dropped', async () => {
  const at = await machine();
  const ledger = join(at.folder, 'Ledger');

  try {
    await layLoader({ from: at.settings.loader, to: at.laid }, ledger, clock(0));
    await writeFile(at.laid, 'another proxy');

    assert.deepEqual(await readLaidLoaders(ledger, clock(0)), []);
    assert.deepEqual(await readdir(ledger), []);
    assert.equal(await readFile(at.laid, 'utf8'), 'another proxy');
  } finally {
    await rm(at.folder, { recursive: true, force: true });
  }
});

/**
 * Another window's loader is left alone while its game may still be starting on it, and whichever
 * of two windows sharing one is over first leaves it to the other.
 */
test('a loader another window laid is starting for a while, and is not taken off from under it', async () => {
  const at = await machine();
  const ledger = join(at.folder, 'Ledger');

  try {
    await mkdir(ledger, { recursive: true });
    await writeFile(
      join(ledger, 'other.json'),
      JSON.stringify({ path: at.laid, sha256: sha('the loader'), pid: OTHER_WINDOW, at: 1000 }),
    );
    const ours = await layLoader({ from: at.settings.loader, to: at.laid }, ledger, clock(1000));

    assert.deepEqual(await readLaidLoaders(ledger, clock(1000)), [{ path: at.laid, starting: true }]);
    assert.deepEqual(
      await readLaidLoaders(ledger, clock(1000 + LOADER_GRACE_MS)),
      [{ path: at.laid, starting: false }],
    );

    // The other window is up, so its game is holding the file: it is left for that window.
    await ours.release();
    assert.equal(await readFile(at.laid, 'utf8'), 'the loader');

    // Its window gone, the record is of nobody: the next look finds a loader nothing is starting on.
    assert.deepEqual(await readLaidLoaders(ledger, clock(1000, [])), [{ path: at.laid, starting: false }]);
  } finally {
    await rm(at.folder, { recursive: true, force: true });
  }
});

test('a loader that cannot be laid leaves no record behind', async () => {
  const at = await machine();
  const ledger = join(at.folder, 'Ledger');

  try {
    await assert.rejects(
      layLoader({ from: at.settings.loader, to: join(at.folder, 'Missing', 'loader.dll') }, ledger, clock(0)),
    );
    assert.deepEqual(await readdir(ledger), []);
  } finally {
    await rm(at.folder, { recursive: true, force: true });
  }
});

function sha(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

function settings(dayz: string, loader: string): MachineSettings {
  return {
    dayz,
    dayzExperimental: '',
    executable: '',
    loader,
    dayzServer: '',
    dayzExperimentalServer: '',
    dayzTools: '',
    pboProject: '',
    signing: false,
    privateKey: '',
    workDrive: '',
    workDriveLetter: 'P:',
    filePatchingRoot: '',
    profiles: '',
    noPause: 1,
    secondClient: { account: '', sandboxie: '', steam: '' },
    builder: 'pboProject',
  };
}
