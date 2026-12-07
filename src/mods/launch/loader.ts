/**
 * The loader of a Grafted launch: a DLL laid beside the diag executable for as long as the launch
 * is up, and taken off again once it is down.
 *
 * A library the executable imports is looked for in the executable's own folder before System32,
 * so a file of the right name put there is loaded into every process started out of that folder.
 * That is the whole of what a loader is, and why it is there only while a Grafted launch is: a
 * Debug launch out of the same folder is the game without it, and so is a Release client, which
 * is started out of the same installation.
 *
 * Which file is the loader is told by its bytes, not by its name. A file at that path with the
 * bytes of the configured loader is ours — a Grafted launch put it there — and whichever launch
 * finds it takes it off: the one that put it there, or the next one, where the editor went down
 * before the first could. A file of that name with any other bytes is somebody else's, and no
 * launch overwrites it or removes it.
 */

import type { FileCopy } from './launch';
import { type GameBuild, type MachineSettings, SETTING, gameProgramOf } from '../machine';
import { samePath, windowsFolder, windowsName, windowsPath } from '../paths';

/** What sits where the loader goes: nothing, the configured loader's bytes, or something else. */
export type LoaderFact = 'none' | 'loader' | 'other';

/** What a launch does with the loader before its processes start, and after they are gone. */
export interface LoaderPlan {
  /** Copied in before the game starts and taken off once the launch is down: Grafted's. */
  readonly put: FileCopy | undefined;
  /** Taken off before the game starts: a loader an earlier Grafted launch did not get to remove. */
  readonly stale: string | undefined;
}

export const NO_LOADER: LoaderPlan = { put: undefined, stale: undefined };

/**
 * Where the loader goes: beside the diag executable, under the name the setting gives it.
 *
 * Beside the diag executable whatever build is asked about, because that is the only place a
 * Grafted launch ever puts it, and so the only place a launch of another build has to look for one
 * left behind. Empty where there is no loader or no diag executable to put it beside.
 */
export function loaderPathOf(settings: MachineSettings, experimental: boolean): string {
  const diag = gameProgramOf(settings, 'Grafted', 'client', experimental).path;

  return settings.loader === '' || diag === ''
    ? ''
    : windowsPath(windowsFolder(diag), windowsName(settings.loader));
}

/**
 * What a launch of this build does with the loader, out of what sits where it goes.
 *
 * A setting that names the file beside the game itself is left alone by every build: taking off
 * the loader would then be deleting the only copy of it.
 */
export function loaderPlanOf(
  settings: MachineSettings,
  build: GameBuild,
  experimental: boolean,
  fact: LoaderFact,
): LoaderPlan {
  const path = loaderPathOf(settings, experimental);
  if (path === '' || samePath(path) === samePath(settings.loader)) {
    return NO_LOADER;
  }

  if (build === 'Grafted') {
    return { put: { from: settings.loader, to: path }, stale: undefined };
  }

  return fact === 'loader' ? { put: undefined, stale: path } : NO_LOADER;
}

/**
 * What a launch does about a loader left beside the game that could not be taken off.
 *
 * Whatever holds it is a game still up out of the same folder, and a game started beside it loads
 * it as well. For the diag build that is worth a sentence and no more. For Release it is the reason
 * not to start at all: the retail client runs BattlEye, and it would come up with a DLL nobody
 * released loaded into it — which is exactly what a Release launch exists not to be.
 */
export function heldLoaderOf(
  build: GameBuild,
  path: string,
  reason: string,
): { readonly refused: boolean; readonly said: string } {
  const held = `The loader a Grafted launch left at ${path} could not be taken off (${reason})`;

  return build === 'Release'
    ? {
        refused: true,
        said:
          `${held}, and the Release client would load it beside BattlEye. Stop the Grafted ` +
          'launch that is holding it, then launch again.',
      }
    : { refused: false, said: `${held}, so this launch loads it as well.` };
}

/**
 * Why a Grafted launch cannot lay its loader down: none is named, the one named is not there, it
 * is the file beside the game itself, or something else already has its name there.
 */
export function loaderRefusalsOf(
  settings: MachineSettings,
  experimental: boolean,
  fact: LoaderFact,
  found: ReadonlySet<string>,
): string[] {
  if (settings.loader === '') {
    return [
      `A Grafted launch lays a loader beside the game, and none is named: point ${SETTING.loader} ` +
        'at the DLL.',
    ];
  }

  if (!found.has(samePath(settings.loader))) {
    return [`The loader is not there: nothing is at ${settings.loader}, which ${SETTING.loader} names.`];
  }

  const path = loaderPathOf(settings, experimental);
  if (path === '') {
    return [];
  }

  if (samePath(path) === samePath(settings.loader)) {
    return [
      `${SETTING.loader} names ${path}, the file beside the game itself. A Grafted launch takes ` +
        'its loader off when it is over, so keep the loader somewhere else and name that copy.',
    ];
  }

  return fact === 'other'
    ? [
        `${path} is already beside the game and is not the loader ${SETTING.loader} names, so a ` +
          'Grafted launch neither replaces it nor takes it off. Move it away to launch Grafted.',
      ]
    : [];
}
