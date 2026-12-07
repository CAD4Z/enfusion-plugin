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
 * bytes of the configured loader is ours, and so is a file whose bytes a Grafted launch recorded
 * when it laid them — the loader as it was before it was rebuilt, or under a name the setting no
 * longer gives. Whichever launch finds one of ours takes it off: the one that put it there, or the
 * next one, where the editor went down before the first could. A file of that name with any other
 * bytes is somebody else's, and no launch overwrites it or removes it.
 *
 * The loader is one file of the installation, and every window shares it. So one laid a moment
 * ago by a Grafted launch of another window, whose game may not have loaded it yet, is left alone,
 * and a launch that would start beside it says so — a Release launch refuses to.
 */

import type { FileCopy } from './launch';
import { type GameBuild, type GameSide, type MachineSettings, SETTING, gameProgramOf } from '../machine';
import { samePath, windowsFolder, windowsName, windowsPath } from '../paths';

/** What sits where the loader goes: nothing, the configured loader's bytes, or something else. */
export type LoaderFact = 'none' | 'loader' | 'other';

/**
 * A loader a Grafted launch laid and recorded, still there with the bytes it laid: wherever it is,
 * whatever the setting says now.
 */
export interface LaidLoader {
  readonly path: string;
  /**
   * Laid a moment ago by a Grafted launch of another window that is still up, whose game may not
   * have loaded it yet: taking it off now would start that game without it.
   */
  readonly starting: boolean;
}

/** What a launch does with the loader before its processes start, and after they are gone. */
export interface LoaderPlan {
  /** Copied in before the game starts and taken off once the launch is down: Grafted's. */
  readonly put: FileCopy | undefined;
  /** Taken off before the game starts: loaders earlier Grafted launches did not get to remove. */
  readonly stale: readonly string[];
}

export const NO_LOADER: LoaderPlan = { put: undefined, stale: [] };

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
 * What sits where the configured loader goes, with the recorded loaders counted as ours: a file
 * whose bytes a Grafted launch laid there is the loader, rebuilt since or not.
 */
function ownFactOf(
  settings: MachineSettings,
  experimental: boolean,
  fact: LoaderFact,
  laid: readonly LaidLoader[],
): LoaderFact {
  const path = loaderPathOf(settings, experimental);

  return fact === 'other' && laid.some((one) => samePath(one.path) === samePath(path)) ? 'loader' : fact;
}

/**
 * What a launch of this build does with the loader, out of what sits where it goes and what the
 * Grafted launches recorded.
 *
 * Every loader of ours that is not being started on in another window is taken off, wherever it
 * is: under the name the setting gives now, or under one it gave before. A Grafted launch then lays
 * its own. A file the setting names itself is never taken off by any build: that would be deleting
 * the only copy of the loader.
 */
export function loaderPlanOf(
  settings: MachineSettings,
  build: GameBuild,
  experimental: boolean,
  fact: LoaderFact,
  laid: readonly LaidLoader[] = [],
): LoaderPlan {
  const path = loaderPathOf(settings, experimental);
  const usable = path !== '' && samePath(path) !== samePath(settings.loader);
  const put = build === 'Grafted' && usable ? { from: settings.loader, to: path } : undefined;
  const ours = ownFactOf(settings, experimental, fact, laid) === 'loader';
  const starting = new Set(laid.filter((one) => one.starting).map((one) => samePath(one.path)));
  const stale = unique([
    ...(usable && ours ? [path] : []),
    ...laid.map((one) => one.path),
  ]).filter(
    (one) =>
      !starting.has(samePath(one)) &&
      samePath(one) !== samePath(settings.loader) &&
      (put === undefined || samePath(one) !== samePath(put.to)),
  );

  return { put, stale };
}

/**
 * What a launch says before it starts about loaders it is not going to take off: one laid a moment
 * ago by a Grafted launch of another window, and a file under the loader's name that is not ours.
 * Only those beside a program this build starts are worth a word — a loader beside the diag build
 * is nothing to a Release launch whose executables are somewhere else.
 *
 * A Release launch refuses over one of ours, because its client runs BattlEye. A file that is not
 * ours is somebody's own choice of DLL, which a launch has no business refusing over, so it is only
 * said.
 */
export function loaderSaidOf(
  settings: MachineSettings,
  build: GameBuild,
  experimental: boolean,
  fact: LoaderFact,
  laid: readonly LaidLoader[],
): { readonly refusals: readonly string[]; readonly warnings: readonly string[] } {
  const folders = new Set(
    (['client', 'server'] as const satisfies readonly GameSide[])
      .map((side) => gameProgramOf(settings, build, side, experimental).path)
      .filter((program) => program !== '')
      .map((program) => samePath(windowsFolder(program))),
  );
  const beside = (path: string): boolean => folders.has(samePath(windowsFolder(path)));
  const path = loaderPathOf(settings, experimental);
  const putting = build === 'Grafted' ? path : '';
  const starting = laid
    .filter((one) => one.starting && beside(one.path) && samePath(one.path) !== samePath(putting))
    .map((one) => one.path);
  const refusals: string[] = [];
  const warnings: string[] = [];

  for (const one of unique(starting)) {
    const said = `A Grafted launch of another window laid its loader at ${one} a moment ago`;

    if (build === 'Release') {
      refusals.push(
        `${said}, and the Release client would load it beside BattlEye. Stop that launch, then ` +
          'launch again.',
      );
    } else {
      warnings.push(`${said}, so this launch loads it as well.`);
    }
  }

  if (
    build !== 'Grafted' &&
    path !== '' &&
    beside(path) &&
    samePath(path) !== samePath(settings.loader) &&
    ownFactOf(settings, experimental, fact, laid) === 'other'
  ) {
    warnings.push(
      `${path} is beside the game under the name of the loader ${SETTING.loader} names, and no ` +
        'Grafted launch laid it there, so it is left as it is and this launch loads it.',
    );
  }

  return { refusals, warnings };
}

/** The same path named twice is one file, and Windows tells neither spelling apart. */
function unique(paths: readonly string[]): string[] {
  const seen = new Set<string>();

  return paths.filter((path) => {
    const key = samePath(path);
    if (path === '' || seen.has(key)) {
      return false;
    }

    seen.add(key);
    return true;
  });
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
  laid: readonly LaidLoader[] = [],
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

  return ownFactOf(settings, experimental, fact, laid) === 'other'
    ? [
        `${path} is already beside the game and is not the loader ${SETTING.loader} names, so a ` +
          'Grafted launch neither replaces it nor takes it off. Move it away to launch Grafted.',
      ]
    : [];
}
