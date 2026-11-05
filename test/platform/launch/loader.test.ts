import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { MachineSettings } from '../../../src/mods/machine';
import { putLoader, readLoaderFact, takeOffLoader } from '../../../src/platform/launch/loader';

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
