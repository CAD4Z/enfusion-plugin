/**
 * The loader of a Grafted launch on the disk: what sits where it goes, laying it down, taking it
 * off, and the ledger of what was laid. Which of those a launch does is decided in
 * `src/mods/launch/loader.ts`.
 *
 * The ledger is a folder of records, one per Grafted launch that laid a loader: where it was laid,
 * the hash of the bytes laid, and the process of the editor window that laid it. One file per
 * launch rather than one shared file, because the windows writing them do not take turns. It is
 * what lets a loader be known as ours after the DLL was rebuilt or the setting was cleared, and
 * what keeps one window from taking off a loader another window's game is still starting on.
 */

import { createHash, randomUUID } from 'node:crypto';
import { copyFile, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { setTimeout as wait } from 'node:timers/promises';
import type { FileCopy } from '../../mods/launch/launch';
import { type LaidLoader, type LoaderFact, loaderPathOf } from '../../mods/launch/loader';
import type { MachineSettings } from '../../mods/machine';
import { samePath, windowsPath } from '../../mods/paths';
import { localAppData } from './launch';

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

/**
 * How long after it was laid a loader of another window's launch is left alone whatever else is
 * known. The game loads it the moment it starts, which is a second or two after the copy; past this
 * the file being held is what says a game is using it.
 */
export const LOADER_GRACE_MS = 60_000;

/** Where the records are kept: beside the run folders, the machine's and not a workspace's. */
export function loaderLedger(): string {
  return windowsPath(localAppData(), 'Enfusion', 'loaders');
}

/** One Grafted launch's record of the loader it laid. */
interface LoaderRecord {
  /** The record's own file, which is removed with it. */
  readonly file: string;
  readonly path: string;
  readonly sha256: string;
  /** The editor process that laid it. */
  readonly pid: number;
  /** When it was laid, in epoch milliseconds. */
  readonly at: number;
}

/** What the ledger is asked with, replaceable by its test. */
export interface LoaderLedgerClock {
  now(): number;
  /** Whether a process of that id is running. */
  alive(pid: number): boolean;
}

const SYSTEM_CLOCK: LoaderLedgerClock = { now: Date.now, alive };

/** Whether a process is running: signal 0 asks without sending anything. */
function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error: unknown) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/** Whether a record belongs to a window other than this one that is still up. */
function otherWindow(record: LoaderRecord, clock: LoaderLedgerClock): boolean {
  return record.pid !== process.pid && clock.alive(record.pid);
}

/**
 * Every recorded loader that is still there with the bytes that were laid, and whether another
 * window's launch is starting on it. A record whose loader is gone or has other bytes now is
 * removed, unless its window may still be in the middle of laying it.
 */
export async function readLaidLoaders(
  ledger: string,
  clock: LoaderLedgerClock = SYSTEM_CLOCK,
): Promise<LaidLoader[]> {
  const records = await recordsIn(ledger);
  const paths = new Map<string, LoaderRecord[]>();

  for (const record of records) {
    const key = samePath(record.path);
    paths.set(key, [...(paths.get(key) ?? []), record]);
  }

  const laid: LaidLoader[] = [];

  for (const same of paths.values()) {
    const there = await readOrNothing(same[0].path);
    const sha256 = there === undefined ? undefined : hashOf(there);
    const fresh = (record: LoaderRecord): boolean =>
      otherWindow(record, clock) && clock.now() - record.at < LOADER_GRACE_MS;

    if (same.some((record) => record.sha256 === sha256)) {
      laid.push({ path: same[0].path, starting: same.some(fresh) });
      continue;
    }

    for (const record of same.filter((one) => !fresh(one))) {
      await rm(record.file, { force: true }).catch(() => undefined);
    }
  }

  return laid;
}

/** A loader laid by this launch, and the way it is taken off again once the launch is over. */
export interface LoaderLease {
  /**
   * Takes the record off, and the loader too unless a Grafted launch of another window that is
   * still up recorded the same file: its game holds it, and it takes it off itself.
   */
  release(patience?: number): Promise<void>;
}

/**
 * The loader laid beside the game, recorded first: a window that looks while the copy is being made
 * already sees whose it is. A copy that fails takes its record with it.
 */
export async function layLoader(
  copy: FileCopy,
  ledger: string,
  clock: LoaderLedgerClock = SYSTEM_CLOCK,
): Promise<LoaderLease> {
  const file = windowsPath(ledger, `${process.pid}-${randomUUID()}.json`);
  const record = {
    path: copy.to,
    sha256: hashOf(await readFile(copy.from)),
    pid: process.pid,
    at: clock.now(),
  };

  await mkdir(ledger, { recursive: true });
  await writeFile(file, JSON.stringify(record), 'utf8');

  try {
    await putLoader(copy);
  } catch (error: unknown) {
    await rm(file, { force: true }).catch(() => undefined);
    throw error;
  }

  return {
    release: async (patience = 0) => {
      await rm(file, { force: true });

      const sharing = (await recordsIn(ledger)).some(
        (other) => samePath(other.path) === samePath(copy.to) && otherWindow(other, clock),
      );
      if (!sharing) {
        await takeOffLoader(copy.to, patience);
      }
    },
  };
}

/** The records in the ledger; one that cannot be read or parsed is not a record. */
async function recordsIn(ledger: string): Promise<LoaderRecord[]> {
  let names: string[];
  try {
    names = await readdir(ledger);
  } catch {
    return [];
  }

  const records: LoaderRecord[] = [];

  for (const name of names.filter((one) => one.toLowerCase().endsWith('.json'))) {
    const file = windowsPath(ledger, name);
    const record = recordOf(file, await readFile(file, 'utf8').catch(() => ''));
    if (record !== undefined) {
      records.push(record);
    }
  }

  return records;
}

function recordOf(file: string, text: string): LoaderRecord | undefined {
  try {
    const value = JSON.parse(text) as Partial<Record<keyof LoaderRecord, unknown>>;
    const { path, sha256, pid, at } = value;

    return typeof path === 'string' &&
      typeof sha256 === 'string' &&
      typeof pid === 'number' &&
      typeof at === 'number'
      ? { file, path, sha256, pid, at }
      : undefined;
  } catch {
    return undefined;
  }
}

function hashOf(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex');
}
