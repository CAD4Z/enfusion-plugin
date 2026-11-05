/**
 * The loader of a Grafted launch on the disk: what sits where it goes, laying it down, and taking
 * it off. Which of those a launch does is decided in `src/mods/launch/loader.ts`.
 */

import { copyFile, readFile, rm } from 'node:fs/promises';
import { setTimeout as wait } from 'node:timers/promises';
import type { FileCopy } from '../../mods/launch/launch';
import { type LoaderFact, loaderPathOf } from '../../mods/launch/loader';
import type { MachineSettings } from '../../mods/machine';

/**
 * Whether the file where the loader goes is nothing, the configured loader byte for byte, or
 * something else. A loader that cannot be read cannot vouch for anything, so whatever sits there
 * then is somebody else's.
 */
export async function readLoaderFact(
  settings: MachineSettings,
  experimental: boolean,
): Promise<LoaderFact> {
  const path = loaderPathOf(settings, experimental);
  if (path === '') {
    return 'none';
  }

  return factAt(settings.loader, path);
}

async function factAt(loader: string, path: string): Promise<LoaderFact> {
  const there = await readOrNothing(path);
  if (there === undefined) {
    return 'none';
  }

  const own = await readOrNothing(loader);

  return own?.equals(there) === true ? 'loader' : 'other';
}

async function readOrNothing(path: string): Promise<Buffer | undefined> {
  try {
    return await readFile(path);
  } catch {
    return undefined;
  }
}

/**
 * The loader laid beside the game. A copy that fails over the loader's own bytes is no failure: a
 * game still up from another window holds the file, and what it holds is what was to be put there.
 */
export async function putLoader(copy: FileCopy): Promise<void> {
  try {
    await copyFile(copy.from, copy.to);
  } catch (error) {
    if ((await factAt(copy.from, copy.to)) !== 'loader') {
      throw error;
    }
  }
}

/** How long a loader that is still loaded is waited for before taking it off is given up on. */
export const LOADER_PATIENCE_MS = 10_000;

const RETRY_MS = 250;

/**
 * The loader taken off, waiting up to `patience` for the processes that hold it to let go.
 *
 * Windows will not delete a library a process has loaded, and a process that was just killed is
 * not gone the moment `taskkill` returns — nor is a second client still on its way down beside it.
 * A file that is already gone is the work done.
 */
export async function takeOffLoader(path: string, patience = 0): Promise<void> {
  const until = Date.now() + patience;

  for (;;) {
    try {
      await rm(path, { force: true });
      return;
    } catch (error) {
      if (!isHeld(error) || Date.now() >= until) {
        throw error;
      }

      await wait(RETRY_MS);
    }
  }
}

function isHeld(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException).code;

  return code === 'EBUSY' || code === 'EPERM' || code === 'EACCES';
}
