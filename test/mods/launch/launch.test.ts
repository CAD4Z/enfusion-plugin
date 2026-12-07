import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Launch, Target } from '../../../src/mods/enf';
import {
  type FilePatchingPlan,
  type GameEntry,
  type LaunchInput,
  type LaunchMod,
  type LaunchPlan,
  type LaunchTarget,
  type TargetSource,
  filePatchingPlanOf,
  launchPathsOf,
  launchPlanOf,
  runRootOf,
  scriptDebugRolesOf,
  targetById,
  targetsOf,
} from '../../../src/mods/launch/launch';
import { NO_LOADER } from '../../../src/mods/launch/loader';
import type { GameBuild, MachineSettings } from '../../../src/mods/machine';
import { modNameOf } from '../../../src/mods/modName';
import type { LinkFact } from '../../../src/mods/workDrive';

const GAME = 'D:\\SteamLibrary\\steamapps\\common\\DayZ';
const DIAG = `${GAME}\\DayZDiag_x64.exe`;

/** The retail pair, out of the two installations Steam keeps them in. */
const RETAIL_CLIENT = `${GAME}\\DayZ_x64.exe`;
const SERVER_GAME = 'D:\\SteamLibrary\\steamapps\\common\\DayZServer';
const RETAIL_SERVER = `${SERVER_GAME}\\DayZServer_x64.exe`;

const RUN = 'C:\\Users\\dev\\AppData\\Local\\Enfusion\\run\\Repo';
const MOD_A = mod('ModA', 'F:\\Code\\Repo\\ModA');
const MOD_B = mod('ModB', 'F:\\Code\\Repo\\ModB');

/** The arguments every client is started with, which no test is about and every one carries. */
const CLIENT_ARGUMENTS: readonly string[] = [
  '-filePatching',
  '-scriptDebug=true',
  '-newErrorsAreWarnings=1',
  '-doLogs',
  '-adminlog',
  '-nosplash',
  '-debugger=127.0.0.1',
  '-debuggerPort=41000',
];

/** And the server's. */
const SERVER_ARGUMENTS: readonly string[] = [
  '-server',
  '-filePatching',
  '-scriptDebug=true',
  '-newErrorsAreWarnings=1',
  '-doLogs',
  '-adminlog',
  '-nopause',
  '-nosplash',
  '-world=none',
  // No `-debuggerPort`: a server writes over whatever it is given and dials 1001 regardless.
  '-debugger=127.0.0.1',
];

/**
 * The whole plan for the plainest case there is: one mod, one target, everything in place.
 * Compared entire, because what a launch is worth checking is the command line it will run and the
 * folder it will run it in — not which functions were called on the way there.
 */
test('a client target comes out as the run folder, its links and one command line', () => {
  const plan = launchPlanOf(input());

  assert.deepEqual(plan, {
    refusals: [],
    warnings: [],
    filePatching: {
      root: `${RUN}\\game`,
      junctions: [
        { path: `${RUN}\\game\\Addons`, target: `${GAME}\\Addons` },
        { path: `${RUN}\\game\\sakhal`, target: `${GAME}\\sakhal` },
        { path: `${RUN}\\game\\ModA`, target: MOD_A.prefixRoot },
      ],
      remove: [],
      copies: [{ from: `${GAME}\\steam_appid.txt`, to: `${RUN}\\game\\steam_appid.txt` }],
      conflicts: [],
    },
    folders: [`${RUN}\\game`, `${RUN}\\profiles\\ModA\\client`],
    fresh: [],
    copies: [
      { from: `${MOD_A.root}\\Profiles\\Global`, to: `${RUN}\\profiles\\ModA\\client` },
      { from: `${MOD_A.root}\\Profiles\\Dev`, to: `${RUN}\\profiles\\ModA\\client` },
      { from: `${MOD_A.root}\\Profiles\\Client`, to: `${RUN}\\profiles\\ModA\\client` },
    ],
    windowSettings: [`${RUN}\\profiles\\ModA\\client\\Users\\dev\\DayZ.cfg`],
    backgroundUpdates: [{ path: `${RUN}\\profiles\\ModA\\client\\Users\\SurvivorA\\dev_settings.DayZProfile`, mode: 1 }],
    loader: NO_LOADER,
    processes: [
      {
        role: 'client',
        what: 'Starting the client for Chernarus',
        program: DIAG,
        arguments: [
          ...CLIENT_ARGUMENTS,
          '-name=SurvivorA',
          `-profiles=${RUN}\\profiles\\ModA\\client`,
          '-mod=P:\\Mods\\@ModA',
          '-mission=dayzOffline.chernarusplus',
        ],
        cwd: `${RUN}\\game`,
      },
    ],
  });
});

/**
 * And the whole plan for what the ticket is about: one launch, two processes, the server first and
 * a client that joins it. The profile, the mission and the `server.cfg` all come out of the mod
 * the target names, which is what makes the same target the same launch on another machine.
 */
test('a target that puts up both starts the server and a client that joins it', () => {
  const plan = launchPlanOf(input({ target: target({ run: 'both' }) }));

  assert.deepEqual(plan.refusals, []);
  assert.deepEqual(plan.warnings, []);
  assert.deepEqual(plan.folders, [
    `${RUN}\\game`,
    `${RUN}\\profiles\\ModA\\server`,
    `${RUN}\\profiles\\ModA\\client`,
    `${RUN}\\missions\\ModA.chernarusplus`,
  ]);
  // A file deleted from a mission layer must be gone from the mission the server loads as well.
  assert.deepEqual(plan.fresh, [`${RUN}\\missions\\ModA.chernarusplus`]);
  assert.deepEqual(plan.copies, [
    { from: `${MOD_A.root}\\Profiles\\Global`, to: `${RUN}\\profiles\\ModA\\server` },
    { from: `${MOD_A.root}\\Profiles\\Dev`, to: `${RUN}\\profiles\\ModA\\server` },
    { from: `${MOD_A.root}\\Profiles\\Server`, to: `${RUN}\\profiles\\ModA\\server` },
    { from: `${MOD_A.root}\\Profiles\\Maps\\chernarusplus`, to: `${RUN}\\profiles\\ModA\\server` },
    { from: `${MOD_A.root}\\Profiles\\Global`, to: `${RUN}\\profiles\\ModA\\client` },
    { from: `${MOD_A.root}\\Profiles\\Dev`, to: `${RUN}\\profiles\\ModA\\client` },
    { from: `${MOD_A.root}\\Profiles\\Client`, to: `${RUN}\\profiles\\ModA\\client` },
    {
      from: `${MOD_A.root}\\Missions\\ModA.chernarusplus`,
      to: `${RUN}\\missions\\ModA.chernarusplus`,
    },
    { from: `${MOD_A.root}\\Missions\\Global`, to: `${RUN}\\missions\\ModA.chernarusplus` },
    { from: `${MOD_A.root}\\Missions\\Dev`, to: `${RUN}\\missions\\ModA.chernarusplus` },
  ]);
  assert.deepEqual(plan.processes, [
    {
      role: 'server',
      what: 'Starting the server for Chernarus',
      program: DIAG,
      arguments: [
        ...SERVER_ARGUMENTS,
        '-port=2302',
        `-config=${MOD_A.root}\\server.cfg`,
        `-profiles=${RUN}\\profiles\\ModA\\server`,
        `-mission=${RUN}\\missions\\ModA.chernarusplus`,
        '-mod=P:\\Mods\\@ModA',
      ],
      cwd: `${RUN}\\game`,
    },
    {
      role: 'client',
      what: 'Starting the client for Chernarus',
      program: DIAG,
      arguments: [
        ...CLIENT_ARGUMENTS,
        '-name=SurvivorA',
        `-profiles=${RUN}\\profiles\\ModA\\client`,
        '-mod=P:\\Mods\\@ModA',
        '-connect=127.0.0.1',
        '-port=2302',
      ],
      cwd: `${RUN}\\game`,
    },
  ]);
});

test('the background mode reaches both clients in every build without changing the server', () => {
  for (const build of ['Debug', 'Release', 'Grafted'] as const) {
    for (const noPause of [0, 1, 2] as const) {
      const launch = input({
        build,
        target: target({ run: 'both' }),
        settings: settings({ noPause, loader: LOADER }),
      });
      const primaryPlan = launchPlanOf(launch);
      const secondPlan = launchPlanOf(launch, ['client2']);
      assert.deepEqual(primaryPlan.refusals, []);
      assert.deepEqual(secondPlan.refusals, []);
      const primary = primaryPlan.processes;
      const second = secondPlan.processes;
      for (const client of [...primary, ...second].filter((process) => process.role !== 'server')) {
        assert.deepEqual(
          client.arguments.filter((argument) => argument.startsWith('-nopause')),
          [],
        );
      }
      assert.equal(primaryPlan.backgroundUpdates[0]?.mode, noPause);
      assert.equal(secondPlan.backgroundUpdates[0]?.mode, noPause);
      assert.match(primaryPlan.backgroundUpdates[0]?.path ?? '', /client\\Users\\SurvivorA\\dev_settings\.DayZProfile$/);
      assert.match(secondPlan.backgroundUpdates[0]?.path ?? '', /client2\\Users\\SurvivorB\\dev_settings\.DayZProfile$/);
      assert.deepEqual(
        primary.find((process) => process.role === 'server')?.arguments.filter(
          (argument) => argument.startsWith('-nopause'),
        ),
        ['-nopause'],
      );
    }
  }
});

/**
 * And the whole plan for the same target as a Release launch, which is what the choice buys.
 *
 * Everything that makes it a launch of this mod is unchanged — the profiles, the mission, the
 * `-mod=` out of the built pbo. What changes is what the two processes are: two programs out of
 * two installations, started where they are installed, given none of the diag arguments, and with
 * no mirror made for them at all.
 */
test('a Release target starts the retail pair where they are installed, and patches nothing', () => {
  const plan = launchPlanOf(input({ build: 'Release', target: target({ run: 'both' }) }));

  assert.deepEqual(plan.refusals, []);
  assert.deepEqual(plan.filePatching, {
    root: `${RUN}\\game`,
    junctions: [],
    remove: [],
    copies: [],
    conflicts: [],
  });
  assert.deepEqual(plan.folders, [
    `${RUN}\\profiles\\ModA\\server`,
    `${RUN}\\profiles\\ModA\\client`,
    `${RUN}\\missions\\ModA.chernarusplus`,
  ]);
  assert.deepEqual(plan.processes, [
    {
      role: 'server',
      what: 'Starting the server for Chernarus',
      program: RETAIL_SERVER,
      arguments: [
        '-server',
        '-doLogs',
        '-adminlog',
        '-nopause',
        '-nosplash',
        '-world=none',
        '-port=2302',
        `-config=${MOD_A.root}\\server.cfg`,
        `-profiles=${RUN}\\profiles\\ModA\\server`,
        `-mission=${RUN}\\missions\\ModA.chernarusplus`,
        '-mod=P:\\Mods\\@ModA',
      ],
      cwd: SERVER_GAME,
    },
    {
      role: 'client',
      what: 'Starting the client for Chernarus',
      program: RETAIL_CLIENT,
      arguments: [
        '-doLogs',
        '-adminlog',
        '-nosplash',
        '-name=SurvivorA',
        `-profiles=${RUN}\\profiles\\ModA\\client`,
        '-mod=P:\\Mods\\@ModA',
        '-connect=127.0.0.1',
        '-port=2302',
      ],
      cwd: GAME,
    },
  ]);
});

/** The DLL a Grafted launch lays beside the game, kept where the game folder is not. */
const LOADER = 'C:\\Tools\\Loader\\loader.dll';
const LAID = `${GAME}\\loader.dll`;

/**
 * Grafted is Debug and something more, so it is compared against Debug whole: the same mirror, the
 * same command lines, the same folders, and the loader beside the diag executable on top.
 */
test('a Grafted launch is the Debug launch with the loader laid beside the diag executable', () => {
  const both = target({ run: 'both' });
  const loaded = settings({ loader: LOADER });
  const debug = launchPlanOf(input({ target: both, settings: loaded }));
  const grafted = launchPlanOf(input({ build: 'Grafted', target: both, settings: loaded }));

  assert.deepEqual(grafted.refusals, []);
  assert.deepEqual(grafted.loader, { put: { from: LOADER, to: LAID }, stale: [] });
  assert.deepEqual({ ...grafted, loader: NO_LOADER }, debug);
});

/** Every reason the loader cannot be laid down stops the launch before anything is made. */
test('a Grafted launch refuses without a loader it can lay down and take off again', () => {
  const grafted = (over: Partial<LaunchInput>): LaunchPlan =>
    launchPlanOf(input({ build: 'Grafted', ...over }));
  const loaded = settings({ loader: LOADER });

  assert.match(grafted({}).refusals.join(' '), /none is named: point enfusion\.grafted\.loader/);
  assert.match(
    grafted({ settings: loaded, found: [] }).refusals.join(' '),
    /nothing is at C:\\Tools\\Loader\\loader\.dll/,
  );
  // The file beside the game itself would be deleted once the launch is over.
  assert.match(
    grafted({ settings: settings({ loader: LAID.toLowerCase() }) }).refusals.join(' '),
    /the file beside the game itself/,
  );
  // Somebody else's file of the same name is neither overwritten nor removed.
  const other = grafted({ settings: loaded, loader: 'other' });
  assert.match(other.refusals.join(' '), /is not the loader enfusion\.grafted\.loader names/);
  assert.deepEqual(other.processes, []);
  assert.deepEqual(other.loader, NO_LOADER);

  // The loader already there, from a launch that could not take it off, is laid down over itself.
  assert.deepEqual(grafted({ settings: loaded, loader: 'loader' }).refusals, []);
});

/**
 * The loader is only ever there while a Grafted launch is up, so one a launch finds there was left
 * behind — and the game a Debug or a Release launch starts out of that folder would load it.
 */
test('a launch of another build takes off the loader a Grafted launch left, and nothing else', () => {
  const loaded = settings({ loader: LOADER });

  for (const build of ['Debug', 'Release'] as const) {
    assert.deepEqual(launchPlanOf(input({ build, settings: loaded, loader: 'loader' })).loader, {
      put: undefined,
      stale: [LAID],
    });
    assert.deepEqual(launchPlanOf(input({ build, settings: loaded, loader: 'other' })).loader, NO_LOADER);
    assert.deepEqual(launchPlanOf(input({ build, settings: loaded })).loader, NO_LOADER);
  }

  // With the setting naming the file beside the game, that file is the only copy of the loader.
  const itself = settings({ loader: LAID });
  assert.deepEqual(launchPlanOf(input({ settings: itself, loader: 'loader' })).loader, NO_LOADER);
});

/**
 * A loader left behind is known by the bytes that were laid, not only by the bytes the setting names
 * now: rebuilt since, or laid under a name the setting no longer gives, it is still ours.
 */
test('a loader a Grafted launch recorded is taken off after a rebuild or a cleared setting', () => {
  const loaded = settings({ loader: LOADER });
  const laid = [{ path: LAID, starting: false }];

  for (const build of ['Debug', 'Release'] as const) {
    const rebuilt = launchPlanOf(input({ build, settings: loaded, loader: 'other', laid }));

    assert.deepEqual(rebuilt.refusals, []);
    assert.deepEqual(rebuilt.warnings, []);
    assert.deepEqual(rebuilt.loader, { put: undefined, stale: [LAID] });
    assert.deepEqual(launchPlanOf(input({ build, laid })).loader, { put: undefined, stale: [LAID] });
  }

  // A Grafted launch lays the rebuilt loader over the old one rather than refusing over it.
  const grafted = launchPlanOf(input({ build: 'Grafted', settings: loaded, loader: 'other', laid }));
  assert.deepEqual(grafted.refusals, []);
  assert.deepEqual(grafted.loader, { put: { from: LOADER, to: LAID }, stale: [] });

  // And one under a name it no longer gives is taken off before its own goes down.
  const renamed = launchPlanOf(
    input({ build: 'Grafted', settings: loaded, laid: [{ path: `${GAME}\\old.dll`, starting: false }] }),
  );
  assert.deepEqual(renamed.loader.stale, [`${GAME}\\old.dll`]);
});

/** A file of the loader's name that no Grafted launch laid is somebody's own, and is only named. */
test('a file under the loader name that is not ours is named and left alone', () => {
  const loaded = settings({ loader: LOADER });

  for (const build of ['Debug', 'Release'] as const) {
    const plan = launchPlanOf(input({ build, settings: loaded, loader: 'other' }));

    assert.deepEqual(plan.refusals, []);
    assert.match(plan.warnings.join(' '), /no Grafted launch laid it there/);
    assert.deepEqual(plan.loader, NO_LOADER);
  }
});

/**
 * Another window's Grafted launch laid its loader a moment ago and its game may not have loaded it
 * yet: taking it off would start that game without it, and a Release client beside it would load it.
 */
test('a loader another window is starting on is left alone, and Release refuses over it', () => {
  const loaded = settings({ loader: LOADER });
  const laid = [{ path: LAID, starting: true }];

  const debug = launchPlanOf(input({ settings: loaded, loader: 'loader', laid }));
  assert.deepEqual(debug.refusals, []);
  assert.deepEqual(debug.loader, NO_LOADER);
  assert.match(debug.warnings.join(' '), /another window laid its loader .* so this launch loads it/);

  const release = launchPlanOf(input({ build: 'Release', settings: loaded, loader: 'loader', laid }));
  assert.match(release.refusals.join(' '), /would load it beside BattlEye/);
  assert.deepEqual(release.processes, []);

  // A Grafted launch shares the very file it would lay itself.
  const grafted = launchPlanOf(input({ build: 'Grafted', settings: loaded, loader: 'loader', laid }));
  assert.deepEqual(grafted.refusals, []);
  assert.deepEqual(grafted.warnings, []);
  assert.deepEqual(grafted.loader, { put: { from: LOADER, to: LAID }, stale: [] });

  // A loader beside a diag build kept elsewhere is nothing to the retail client.
  const elsewhere = launchPlanOf(
    input({
      build: 'Release',
      settings: settings({ loader: LOADER, executable: 'D:\\Diag\\DayZDiag_x64.exe' }),
      laid: [{ path: 'D:\\Diag\\loader.dll', starting: true }],
    }),
  );
  assert.deepEqual(elsewhere.refusals, []);
});

test('the loader goes beside whichever diag executable the launch starts', () => {
  const experimental = launchPlanOf(
    input({
      build: 'Grafted',
      target: target({ experimental: true }),
      settings: settings({ loader: LOADER, executable: 'D:\\Diag\\DayZDiag_x64.exe' }),
    }),
  );
  const elsewhere = launchPlanOf(
    input({
      build: 'Grafted',
      settings: settings({ loader: LOADER, executable: 'D:\\Diag\\DayZDiag_x64.exe' }),
    }),
  );

  // An Experimental target ignores the stable override, and so does its loader.
  assert.equal(
    experimental.loader.put?.to,
    'D:\\SteamLibrary\\steamapps\\common\\DayZ Exp\\loader.dll',
  );
  assert.equal(elsewhere.loader.put?.to, 'D:\\Diag\\loader.dll');
});

/** A second client joins a launch whose loader is already down, and is taken off by that launch. */
test('a second client of a Grafted launch lays no loader of its own', () => {
  const plan = launchPlanOf(
    input({ build: 'Grafted', settings: settings({ loader: LOADER }), loader: 'loader' }),
    ['client2'],
  );

  assert.deepEqual(plan.refusals, []);
  assert.deepEqual(plan.loader, NO_LOADER);
  assert.equal(plan.processes[0]?.program, DIAG);
  assert.ok(plan.processes[0]?.arguments.includes('-filePatching'));
});

/** The second client follows the choice like the first: it is the same client, in a sandbox. */
test('a second client is of whichever build the launch it joins is', () => {
  const debug = launchPlanOf(input(), ['client2']).processes[0];
  const release = launchPlanOf(input({ build: 'Release' }), ['client2']).processes[0];

  assert.equal(debug?.program, DIAG);
  assert.equal(debug?.cwd, `${RUN}\\game`);
  assert.ok(debug?.arguments.includes('-filePatching'));
  // No `-debuggerPort`: a `-client2` writes over whatever it is given and dials 1002 regardless.
  assert.ok(debug?.arguments.includes('-debugger=127.0.0.1'));

  assert.equal(release?.program, RETAIL_CLIENT);
  assert.equal(release?.cwd, GAME);
  assert.ok(release?.arguments.includes('-client2'));
  assert.ok(!release?.arguments.some((argument) => argument.startsWith('-debugger')));
  assert.ok(!release?.arguments.includes('-filePatching'));
});

/**
 * The window a client comes up in is asked for in its own settings rather than on its command
 * line: `-window` forced a title bar, so no client is given it, and each client's settings file is
 * put right before it starts. The server has no window of that kind and no such file.
 */
test('every client has its window settings put right, and none is started with -window', () => {
  const both = launchPlanOf(input({ target: target({ run: 'both' }) }));
  const second = launchPlanOf(input(), ['client2']);
  const experimental = launchPlanOf(input({ target: target({ experimental: true }) }));
  const server = launchPlanOf(input({ target: target({ run: 'server' }) }));

  assert.deepEqual(both.windowSettings, [`${RUN}\\profiles\\ModA\\client\\Users\\dev\\DayZ.cfg`]);
  assert.deepEqual(second.windowSettings, [
    `${RUN}\\profiles\\ModA\\client2\\Users\\dev\\DayZ.cfg`,
  ]);
  assert.deepEqual(experimental.windowSettings, [
    `${RUN}\\profiles\\ModA\\client\\Users\\dev\\DayZ Exp.cfg`,
  ]);
  assert.deepEqual(server.windowSettings, []);
  assert.ok(
    [...both.processes, ...second.processes].every((process_) => !process_.arguments.includes('-window')),
  );
});

/** A settings file under a folder with no name would be one the game never reads. */
test('without a Windows account to file them under, no window settings are touched', () => {
  assert.deepEqual(launchPlanOf(input({ user: '' })).windowSettings, []);
});

/** A refused launch touches nothing, the settings included. */
test('a refused launch puts no window settings right', () => {
  const plan = launchPlanOf(input({ target: target({ mod: 'Elsewhere' }) }));

  assert.notDeepEqual(plan.refusals, []);
  assert.deepEqual(plan.windowSettings, []);
});

test('a target that puts up the server alone starts the server and nothing else', () => {
  const plan = launchPlanOf(input({ target: target({ run: 'server' }) }));

  assert.deepEqual(
    plan.processes.map((process_) => process_.role),
    ['server'],
  );
  assert.deepEqual(plan.folders, [
    `${RUN}\\game`,
    `${RUN}\\profiles\\ModA\\server`,
    `${RUN}\\missions\\ModA.chernarusplus`,
  ]);
});

/**
 * The profile is the one part of a launch a developer reads rather than merely runs, so where it
 * lands is a setting. Pointed at the folder the Workbench plugins use, both toolchains write one
 * profile instead of two that drift — the layout under it, `<Mod>\<role>`, is already the same.
 */
test('the profiles go where the settings say, and the mirror of the game stays where it is', () => {
  const plan = launchPlanOf(
    input({
      target: target({ run: 'both' }),
      settings: settings({ profiles: 'P:\\Profiles' }),
    }),
  );

  assert.deepEqual(plan.folders, [
    `${RUN}\\game`,
    'P:\\Profiles\\ModA\\server',
    'P:\\Profiles\\ModA\\client',
    `${RUN}\\missions\\ModA.chernarusplus`,
  ]);
  assert.ok(
    plan.processes.every((process_) =>
      process_.arguments.some((argument) => argument === `-profiles=P:\\Profiles\\ModA\\${process_.role}`),
    ),
  );
  // The file patching root is a mirror of the whole installation, and the work drive is the one
  // place it must never be: both builders read every config on that drive.
  assert.equal(plan.filePatching.root, `${RUN}\\game`);
});

/**
 * The game's root holds a `Missions` of its own, and a launch builds a `missions` of its own. On a
 * filesystem that tells neither name apart those would be the one folder — the junction could not
 * be made, or the mission would be written through it into the DayZ installation. So nothing of
 * ours goes inside the folder the game's root is mirrored into.
 */
test('nothing a launch builds sits inside the folder the game root is mirrored into', () => {
  const plan = launchPlanOf(
    input({
      target: target({ run: 'both' }),
      game: { entries: [folder('Addons'), folder('Missions'), folder('profiles')] },
    }),
  );

  assert.deepEqual(plan.filePatching.conflicts, []);
  assert.ok(
    plan.filePatching.junctions.some((junction) => junction.path === `${RUN}\\game\\Missions`),
    plan.filePatching.junctions.map((junction) => junction.path).join(' '),
  );

  const mirrored = `${RUN}\\game\\`.toLowerCase();
  for (const path of [...plan.folders.slice(1), ...plan.copies.map((copy) => copy.to)]) {
    assert.ok(!path.toLowerCase().startsWith(mirrored), path);
  }
});

/** A client that has a server to join has no business loading a mission of its own. */
test('a client joining the local server is not given an offline mission as well', () => {
  const plan = launchPlanOf(input({ target: target({ run: 'both' }) }));
  const client = plan.processes.find((process_) => process_.role === 'client');

  assert.ok(!client?.arguments.some((argument) => argument.startsWith('-mission=')));
});

/**
 * The one thing the run folder exists for. A hardcoded list of engine folders is what the previous
 * implementation had, and what it had wrong: `bliss` has not shipped with the game for years and
 * `sakhal` arrived without anybody adding it.
 */
test('the game root is mirrored by listing it, whatever it happens to hold', () => {
  const plan = patching({
    entries: [
      folder('Addons'),
      folder('bliss'),
      folder('sakhal'),
      folder('BattlEye'),
      folder('!Workshop'),
    ],
  });

  assert.deepEqual(
    plan.junctions.map((junction) => junction.path),
    [
      `${RUN}\\Addons`,
      `${RUN}\\bliss`,
      `${RUN}\\sakhal`,
      `${RUN}\\BattlEye`,
      `${RUN}\\!Workshop`,
      `${RUN}\\ModA`,
    ],
  );
});

test('a world added by a patch is linked without anything being told about it', () => {
  const plan = patching({ entries: [folder('Addons'), folder('enoch'), folder('newworld')] });

  assert.ok(plan.junctions.some((junction) => junction.target === `${GAME}\\newworld`));
});

/**
 * The executables and their libraries are what the rest of the root is, and the game finds those
 * through the path it was started by. Copying them would mean copying the installation.
 */
test('every file of the game root is carried over but the programs and the logs', () => {
  const plan = patching({
    entries: [
      folder('Addons'),
      file('steam_appid.txt'),
      // The two the engine will not start without, and the reason this is a listing and not a list.
      file('DayZSetting.xml'),
      file('dayz.gproj'),
      file('DayZ_x64.exe'),
      file('DayZDiag_x64.exe'),
      file('steam_api64.dll'),
      file('crash_2025-05-04_21-55-23.log'),
    ],
  });

  assert.deepEqual(plan.copies, [
    { from: `${GAME}\\steam_appid.txt`, to: `${RUN}\\steam_appid.txt` },
    { from: `${GAME}\\DayZSetting.xml`, to: `${RUN}\\DayZSetting.xml` },
    { from: `${GAME}\\dayz.gproj`, to: `${RUN}\\dayz.gproj` },
  ]);
  assert.deepEqual(
    plan.junctions.map((junction) => junction.path),
    [`${RUN}\\Addons`, `${RUN}\\ModA`],
  );
});

test('every mod of the workspace is linked onto the run folder by its prefix root', () => {
  const plan = patching({ mods: [MOD_A, MOD_B] });

  assert.deepEqual(
    plan.junctions.filter((junction) => junction.path.endsWith('ModA') || junction.path.endsWith('ModB')),
    [
      { path: `${RUN}\\ModA`, target: MOD_A.prefixRoot },
      { path: `${RUN}\\ModB`, target: MOD_B.prefixRoot },
    ],
  );
});

test('a link already pointing where it should is left alone', () => {
  const plan = patching({
    present: new Map<string, LinkFact>([
      ['Addons', { kind: 'link', target: `${GAME}\\Addons` }],
      ['ModA', { kind: 'link', target: MOD_A.prefixRoot }],
    ]),
  });

  assert.deepEqual(plan.junctions, [{ path: `${RUN}\\sakhal`, target: `${GAME}\\sakhal` }]);
  assert.deepEqual(plan.remove, []);
});

/** The case a second workspace, a moved mod or a reinstalled game leaves behind. */
test('a link pointing elsewhere is taken off and made again', () => {
  const plan = patching({
    present: new Map<string, LinkFact>([
      ['ModA', { kind: 'link', target: 'F:\\Code\\old\\ModA' }],
    ]),
  });

  assert.deepEqual(plan.remove, [`${RUN}\\ModA`]);
  assert.ok(plan.junctions.some((junction) => junction.target === MOD_A.prefixRoot));
});

test('a link nobody asks for any more is taken off', () => {
  const plan = patching({
    present: new Map<string, LinkFact>([
      ['bliss', { kind: 'link', target: `${GAME}\\bliss` }],
      ['ModD', { kind: 'link', target: 'F:\\Code\\Repo\\ModD\\ModD' }],
    ]),
  });

  assert.deepEqual(plan.remove, [`${RUN}\\bliss`, `${RUN}\\ModD`]);
});

/**
 * The game writes into its working directory, and what it wrote is not ours to delete. Only links
 * are ever taken off, which is what makes the folder safe to keep a log or a crash dump in.
 */
test('what the game left in the run folder is neither removed nor reported', () => {
  const plan = patching({
    present: new Map<string, LinkFact>([
      ['crash.mdmp', { kind: 'occupied' }],
      ['profiles', { kind: 'occupied' }],
    ]),
  });

  assert.deepEqual(plan.remove, []);
  assert.deepEqual(plan.conflicts, []);
});

test('something real sitting where a junction has to go is a conflict, not a deletion', () => {
  const plan = patching({ present: new Map<string, LinkFact>([['Addons', { kind: 'occupied' }]]) });

  assert.deepEqual(plan.conflicts, [`${RUN}\\Addons`]);
  assert.deepEqual(plan.remove, []);
  assert.ok(!plan.junctions.some((junction) => junction.path === `${RUN}\\Addons`));
});

/** Windows tells neither the case of a name nor the separator of a path apart, and neither does this. */
test('a link is recognised whatever the case it was written in', () => {
  const plan = patching({
    present: new Map<string, LinkFact>([['moda', { kind: 'link', target: MOD_A.prefixRoot.toUpperCase() }]]),
  });

  assert.ok(!plan.junctions.some((junction) => junction.path.endsWith('ModA')));
  assert.deepEqual(plan.remove, []);
});

test('a mod named after a folder of the game takes the name', () => {
  const addons = mod('Addons', 'F:\\Code\\Addons');
  const plan = patching({ mods: [addons] });

  assert.deepEqual(plan.junctions, [
    { path: `${RUN}\\Addons`, target: addons.prefixRoot },
    { path: `${RUN}\\sakhal`, target: `${GAME}\\sakhal` },
  ]);
});

test('the run folder goes under LOCALAPPDATA, one per workspace, unless a setting says otherwise', () => {
  const workspace = { name: 'Repo', folders: ['F:\\Code\\Repo'] };
  const defaultRoot = runRootOf('', 'C:\\Users\\dev\\AppData\\Local', workspace);
  assert.match(defaultRoot, /^C:\\Users\\dev\\AppData\\Local\\Enfusion\\run\\Repo-[a-f0-9]{16}$/);
  assert.equal(runRootOf('D:\\Run', '', workspace), defaultRoot.replace(
    'C:\\Users\\dev\\AppData\\Local\\Enfusion\\run', 'D:\\Run',
  ));
});

test('a workspace named what a folder cannot be called still gets a folder', () => {
  const root = (name: string) => runRootOf('D:\\Run', '', { name, folders: ['F:\\Code\\Repo'] });
  assert.match(root('Repo (Workspace)'), /^D:\\Run\\Repo \(Workspace\)-[a-f0-9]{16}$/);
  assert.match(root('a/b:c'), /^D:\\Run\\a-b-c-[a-f0-9]{16}$/);
  assert.match(root('   '), /^D:\\Run\\workspace-[a-f0-9]{16}$/);
});

test('same-named checkouts and workspace files cannot share launch artifacts', () => {
  const root = (folder: string) => runRootOf('D:\\Run', '', { name: 'MyMod', folders: [folder] });
  assert.notEqual(root('F:\\checkout-a\\MyMod'), root('F:\\checkout-b\\MyMod'));
  assert.equal(root('F:\\checkout-a\\MyMod'), root('f:/checkout-a/./mymod/'));
  const workspace = { name: 'MyMod', folders: ['F:\\MyMod'] };
  assert.notEqual(
    runRootOf('D:\\Run', '', { ...workspace, file: 'F:\\first\\test.code-workspace' }),
    runRootOf('D:\\Run', '', { ...workspace, file: 'F:\\second\\test.code-workspace' }),
  );
  assert.equal(
    runRootOf('D:\\Run', '', { ...workspace, folders: ['F:\\a', 'F:\\b'] }),
    runRootOf('D:\\Run', '', { ...workspace, folders: ['f:/b/', 'f:/a'] }),
  );
});

test('a client target with no map comes up at the main menu rather than in a mission', () => {
  const plan = launchPlanOf(input({ target: target({ map: undefined }) }));

  assert.ok(!plan.processes[0]?.arguments.some((argument) => argument.startsWith('-mission=')));
});

/**
 * Load order is the order that was written, ours and other people's alike. Nothing is appended to
 * the list — which is what makes naming one of the workspace's own early a way of loading it
 * early, rather than a way of loading it twice.
 */
test('the mods reach the command line in the order the list wrote them, ours among them', () => {
  const plan = launchPlanOf(
    input({
      mods: [MOD_A, MOD_B],
      target: target({
        launch: launch({ mods: ['@ModX', 'ModB', 'A-Mod-With-Dashes', 'ModA'] }),
      }),
    }),
  );

  assert.ok(
    plan.processes[0]?.arguments.includes(
      '-mod=P:\\Mods\\@ModX;P:\\Mods\\@ModB;P:\\Mods\\@A-Mod-With-Dashes;P:\\Mods\\@ModA',
    ),
    plan.processes[0]?.arguments.join(' '),
  );
});

/**
 * The thing the old behaviour made impossible. A workspace holds mods that not every launch wants
 * — a mod split into a client half and a server half is two of them — and a list that
 * has everything added to it has no way of saying so.
 */
test('a mod of the workspace that no list names is not loaded at all', () => {
  const plan = launchPlanOf(
    input({
      mods: [MOD_A, MOD_B],
      target: target({ launch: launch({ mods: ['ModA'] }) }),
    }),
  );
  const said = plan.processes.flatMap((process_) => process_.arguments).join(' ');

  assert.deepEqual(plan.refusals, []);
  assert.ok(said.includes('-mod=P:\\Mods\\@ModA'), said);
  assert.ok(!said.includes('ModB'), said);
});

for (const build of ['Debug', 'Release'] as const) {
  for (const run of ['client', 'server', 'both'] as const) {
    test(`${build} ${run} loads shared mods and reserves serverMods for the server`, () => {
      const input_ = input({
        build,
        target: target({
          run,
          launch: launch({
            mods: ['@ModX', 'ModA'],
            serverMods: ['ModZ', '@ModY'],
          }),
        }),
      });
      const plan = launchPlanOf(input_);
      const second = launchPlanOf(input_, ['client2']);

      assert.deepEqual(plan.refusals, []);
      assert.deepEqual(second.refusals, []);
      assert.equal(plan.processes.length, run === 'both' ? 2 : 1);
      assert.equal(second.processes.length, 1);
      for (const process_ of [...plan.processes, ...second.processes]) {
        assert.deepEqual(
          process_.arguments.filter((argument) => argument.startsWith('-mod=')),
          ['-mod=P:\\Mods\\@ModX;P:\\Mods\\@ModA'],
        );
        assert.deepEqual(
          process_.arguments.filter((argument) => argument.startsWith('-serverMod=')),
          process_.role === 'server'
            ? ['-serverMod=P:\\Mods\\@ModZ;P:\\Mods\\@ModY']
            : [],
        );
      }
    });
  }
}

test('a target-specific mod list replaces the launch list whole', () => {
  const plan = launchPlanOf(
    input({
      mods: [MOD_A, MOD_B],
      target: target({
        run: 'both',
        mods: ['ModB'],
        launch: launch({ mods: ['ModA'] }),
      }),
      found: ['P:\\Mods\\@ModB\\Addons\\ModB.pbo', `${MOD_A.root}\\server.cfg`],
    }),
  );
  assert.deepEqual(plan.refusals, []);
  assert.equal(plan.processes.length, 2);
  for (const process_ of plan.processes) {
    assert.equal(
      process_.arguments.find((argument) => argument.startsWith('-mod=')),
      '-mod=P:\\Mods\\@ModB',
    );
  }
});

test('an explicitly empty target mod list overrides inherited mods with none', () => {
  const plan = launchPlanOf(
    input({
      target: target({
        run: 'both',
        mods: [],
        launch: launch({ mods: ['ModA'], serverMods: ['@ModW'] }),
      }),
      found: [`${MOD_A.root}\\server.cfg`, 'P:\\Mods\\@ModW'],
    }),
  );

  assert.deepEqual(plan.refusals, []);
  assert.equal(plan.processes.length, 2);
  assert.ok(
    !plan.processes.some((process_) =>
      process_.arguments.some((argument) => argument.startsWith('-mod=')),
    ),
  );
  assert.ok(
    plan.processes.find((process_) => process_.role === 'server')?.arguments.includes(
      '-serverMod=P:\\Mods\\@ModW',
    ),
  );
});

/**
 * The engine only half honours `-debuggerPort`: it reads the argument, then writes over it once it
 * knows which process it is, and a server ends up on 1001 whatever it was told. So the client is
 * given a port and the server is not given one at all — a command line that said otherwise would
 * be a line that means nothing and reads as though it does.
 */
test('the client is told which debugger port to dial and the server is told none', () => {
  const plan = launchPlanOf(input({ target: target({ run: 'both' }) }));
  const client = plan.processes.find((process_) => process_.role === 'client');
  const server = plan.processes.find((process_) => process_.role === 'server');

  assert.ok(client?.arguments.includes('-debuggerPort=41000'), client?.arguments.join(' '));
  assert.ok(client?.arguments.includes('-debugger=127.0.0.1'), client?.arguments.join(' '));
  assert.ok(
    !server?.arguments.some((argument) => argument.startsWith('-debuggerPort=')),
    server?.arguments.join(' '),
  );
  assert.ok(server?.arguments.includes('-debugger=127.0.0.1'), server?.arguments.join(' '));
});

/**
 * The second client is not part of what a target puts up — it is asked for while the first is
 * already playing — so it is planned on its own. What makes it a second rather than a repeat is
 * `-client2`, which the engine reads to meet it on a debugger port of its own, and a profile it
 * does not share with the first.
 */
test('a second client is planned alone, with -client2, its own profile and a server to join', () => {
  const plan = launchPlanOf(input({ target: target({ run: 'both' }) }), ['client2']);

  assert.deepEqual(plan.refusals, []);
  // Nothing of the run folder is remade: it is there, its links are made, and the game that is
  // already up holds the files that were copied into it.
  assert.deepEqual(plan.filePatching.junctions, []);
  assert.deepEqual(plan.filePatching.copies, []);
  assert.deepEqual(plan.filePatching.remove, []);
  assert.deepEqual(plan.folders, [`${RUN}\\profiles\\ModA\\client2`]);
  assert.deepEqual(plan.copies, [
    { from: `${MOD_A.root}\\Profiles\\Global`, to: `${RUN}\\profiles\\ModA\\client2` },
    { from: `${MOD_A.root}\\Profiles\\Dev`, to: `${RUN}\\profiles\\ModA\\client2` },
    { from: `${MOD_A.root}\\Profiles\\Client`, to: `${RUN}\\profiles\\ModA\\client2` },
  ]);
  assert.deepEqual(plan.processes, [
    {
      role: 'client2',
      what: 'Starting the second client for Chernarus',
      program: DIAG,
      arguments: [
        // No port of its own is said: the engine forces a `-client2` to 1002 whatever it is told.
        ...CLIENT_ARGUMENTS.filter((argument) => !argument.startsWith('-debugger')),
        '-client2',
        '-debugger=127.0.0.1',
        '-name=SurvivorB',
        `-profiles=${RUN}\\profiles\\ModA\\client2`,
        '-mod=P:\\Mods\\@ModA',
        '-connect=127.0.0.1',
        '-port=2302',
      ],
      cwd: `${RUN}\\game`,
    },
  ]);
});

/** With no server up there is nothing to join: the second client plays the same offline mission. */
test('a second client added to a client launch loads the offline mission rather than joining', () => {
  const plan = launchPlanOf(input({ target: target({ run: 'client' }) }), ['client2']);
  const [process] = plan.processes;

  assert.ok(process?.arguments.includes('-mission=dayzOffline.chernarusplus'));
  assert.equal(process?.arguments.some((argument) => argument.startsWith('-connect=')), false);
});

/** An empty `-mod=` is not the same thing as no `-mod=`: the game takes it badly. */
test('a mod list nobody filled in is left off the command line rather than passed empty', () => {
  const plan = launchPlanOf(
    input({
      target: target({ run: 'both', launch: launch({ mods: [], serverMods: [] }) }),
      found: [`${MOD_A.root}\\server.cfg`, `${MOD_A.root}\\Missions\\ModA.chernarusplus`],
    }),
  );
  const said = plan.processes.flatMap((process_) => process_.arguments);

  assert.deepEqual(plan.refusals, []);
  assert.ok(!said.some((argument) => argument.startsWith('-mod=')), said.join(' '));
  assert.ok(!said.some((argument) => argument.startsWith('-serverMod=')), said.join(' '));
  assert.ok(!said.some((argument) => argument.endsWith('=')), said.join(' '));
});

test('a relative mods directory is counted from the file that set it', () => {
  const plan = launchPlanOf(
    input({ target: target({ launch: launch({ modsDirectory: '..\\Build' }) }) }),
  );

  assert.ok(
    plan.processes[0]?.arguments.includes('-mod=F:\\Code\\Repo\\ModA\\..\\Build\\@ModA'),
    plan.processes[0]?.arguments.join(' '),
  );
});

/**
 * The profile and the mission are the target's mod's own. A launch that took them from whatever
 * else the workspace holds would be a different launch on every machine.
 */
test('the profile and the mission come from the target’s mod, not from its neighbours', () => {
  const plan = launchPlanOf(
    input({ mods: [MOD_A, MOD_B], target: target({ run: 'both', mod: 'ModB' }) }),
  );

  assert.ok(
    plan.copies.every((copy) => copy.from.startsWith(MOD_B.root)),
    plan.copies.map((copy) => copy.from).join(' '),
  );
  assert.deepEqual(plan.folders, [
    `${RUN}\\game`,
    `${RUN}\\profiles\\ModB\\server`,
    `${RUN}\\profiles\\ModB\\client`,
    `${RUN}\\missions\\ModB.chernarusplus`,
  ]);
});

test('a named serverConfig is taken relative to the target’s mod', () => {
  const plan = launchPlanOf(
    input({
      target: target({ run: 'server', serverConfig: 'Configs\\dev.cfg' }),
      found: [
        `${MOD_A.root}\\Configs\\dev.cfg`,
        'P:\\Mods\\@ModA\\Addons\\ModA.pbo',
        `${MOD_A.root}\\Missions\\ModA.chernarusplus`,
      ],
    }),
  );

  assert.deepEqual(plan.refusals, []);
  assert.ok(
    plan.processes[0]?.arguments.includes(`-config=${MOD_A.root}\\Configs\\dev.cfg`),
    plan.processes[0]?.arguments.join(' '),
  );
});

/**
 * A monorepo configures its dev server once, beside the `workspace.enf` that owns the launch, and
 * a mod that wants its own says so by keeping one.
 */
test('a server.cfg the target’s mod has not got is taken from the file that owns the launch', () => {
  const workspace = target({ run: 'server', configuredIn: 'F:\\Code\\Repo' });
  const plan = launchPlanOf(
    input({
      target: workspace,
      found: [
        'F:\\Code\\Repo\\server.cfg',
        'P:\\Mods\\@ModA\\Addons\\ModA.pbo',
        `${MOD_A.root}\\Missions\\ModA.chernarusplus`,
      ],
    }),
  );

  assert.deepEqual(plan.refusals, []);
  assert.ok(
    plan.processes[0]?.arguments.includes('-config=F:\\Code\\Repo\\server.cfg'),
    plan.processes[0]?.arguments.join(' '),
  );
});

test('a launch refuses when there is no server.cfg to start the server with', () => {
  const plan = launchPlanOf(
    input({
      target: target({ run: 'both', configuredIn: 'F:\\Code\\Repo' }),
      found: ['P:\\Mods\\@ModA\\Addons\\ModA.pbo'],
    }),
  );

  assert.ok(
    plan.refusals.some((refusal) => refusal.includes('no server.cfg')),
    plan.refusals.join(' '),
  );
  assert.ok(
    plan.refusals.some((refusal) => refusal.includes('F:\\Code\\Repo\\server.cfg')),
    plan.refusals.join(' '),
  );
  assert.deepEqual(plan.processes, []);
});

test('a server target with no world to load a mission of is refused', () => {
  const plan = launchPlanOf(input({ target: target({ run: 'server', map: undefined }) }));

  assert.ok(
    plan.refusals.some((refusal) => refusal.includes('"map"')),
    plan.refusals.join(' '),
  );
  assert.deepEqual(plan.processes, []);
});

/**
 * The map ends the name of the mission folder, which is emptied before every launch: a map that
 * walks out of `missions` would have the launch empty whatever folder it landed on.
 */
test('a map that is not the name of a world is refused before anything is emptied', () => {
  for (const map of ['x\\..\\..\\..', '../sakhal', 'C:', 'sakhal.', 'sakhal map']) {
    for (const run of ['server', 'client'] as const) {
      const plan = launchPlanOf(input({ target: target({ run, map }) }));

      assert.match(plan.refusals.join(' '), /is not the name of a world/, `${run}: ${map}`);
      assert.deepEqual(plan.fresh, []);
      assert.deepEqual(plan.processes, []);
    }
  }

  assert.deepEqual(launchPlanOf(input({ target: target({ map: 'chernarus_plus2' }) })).refusals, []);
});

/**
 * The failure this exists to prevent: the game comes up without the mod, whatever depended on it
 * fails in a script error, and it reads as a bug in the mod rather than as a mod never built.
 */
test('a mod that is not built stops the launch and is named', () => {
  const plan = launchPlanOf(
    input({
      mods: [MOD_A, MOD_B],
      target: target({ launch: launch({ mods: ['ModA', 'ModB'] }) }),
      found: [],
    }),
  );

  assert.deepEqual(plan.refusals, [
    'ModA is not built: nothing is at P:\\Mods\\@ModA\\Addons\\ModA.pbo. Build it and ' +
      'launch again.',
    'ModB is not built: nothing is at P:\\Mods\\@ModB\\Addons\\ModB.pbo. Build it and ' +
      'launch again.',
  ]);
  assert.deepEqual(plan.processes, []);
});

test('a mod of several addons is not built until every one of its pbo is there', () => {
  const many = { ...MOD_A, addons: ['ModA', 'ModA_Scripts'] };
  const plan = launchPlanOf(
    input({ mods: [many], found: ['P:\\Mods\\@ModA\\Addons\\ModA.pbo'] }),
  );

  assert.deepEqual(plan.refusals, [
    'ModA is not built: nothing is at P:\\Mods\\@ModA\\Addons\\ModA_Scripts.pbo. Build ' +
      'it and launch again.',
  ]);
});

test('a third-party mod that is not in the mods directory stops the launch and is named', () => {
  const plan = launchPlanOf(
    input({
      target: target({ run: 'both', launch: launch({ mods: ['ModX'], serverMods: ['@ModY'] }) }),
      found: [
        'P:\\Mods\\@ModA\\Addons\\ModA.pbo',
        `${MOD_A.root}\\server.cfg`,
        `${MOD_A.root}\\Missions\\ModA.chernarusplus`,
      ],
    }),
  );

  assert.deepEqual(plan.refusals, [
    '@ModX is not in the mods directory: nothing is at P:\\Mods\\@ModX.',
    '@ModY is not in the mods directory: nothing is at P:\\Mods\\@ModY.',
  ]);
});

test('a missing shared mod stops a server-only launch and is checked before starting', () => {
  const target_ = target({ run: 'server', launch: launch({ mods: ['ModB'] }) });
  const missing = 'P:\\Mods\\@ModB\\Addons\\ModB.pbo';
  assert.ok(launchPathsOf(target_, [MOD_A, MOD_B], settings()).includes(missing));

  const plan = launchPlanOf(
    input({ target: target_, mods: [MOD_A, MOD_B], found: [`${MOD_A.root}\\server.cfg`] }),
  );
  assert.ok(plan.refusals.some((refusal) => refusal.includes(missing)));
  assert.deepEqual(plan.processes, []);
});

/** Only the server ever loads them, so a client-only target is not held up over one. */
test('a server mod that is missing does not stop a target that puts up no server', () => {
  const plan = launchPlanOf(
    input({
      target: target({ launch: launch({ serverMods: ['@ModY'] }) }),
      found: ['P:\\Mods\\@ModA\\Addons\\ModA.pbo'],
    }),
  );

  assert.deepEqual(plan.refusals, []);
});

/** The layers alone make a mission the engine will load, so this is a sentence rather than a stop. */
test('a world the target’s mod keeps no mission for is a warning, not a refusal', () => {
  const plan = launchPlanOf(
    input({
      target: target({ run: 'server' }),
      found: ['P:\\Mods\\@ModA\\Addons\\ModA.pbo', `${MOD_A.root}\\server.cfg`],
    }),
  );

  assert.deepEqual(plan.refusals, []);
  assert.deepEqual(plan.warnings, [
    `Nothing is at ${MOD_A.root}\\Missions\\ModA.chernarusplus, so the server starts with ` +
      "whatever the layers of Missions hold and no mission of ModA's own.",
  ]);
});

/**
 * What the plan wants a yes or no about, which is what the extension asks the disk before making
 * it: the pbo of everything it would load, and where a server is put up its `server.cfg` and the
 * mission it is laid down from — the mod's own, or DayZ's own where the mod keeps none.
 */
test('the paths a launch asks the disk about are the built mods and the server’s own files', () => {
  assert.deepEqual(
    launchPathsOf(
      target({ run: 'client', launch: launch({ mods: ['ModA', 'ModB'] }) }),
      [MOD_A, MOD_B],
      settings(),
    ),
    ['P:\\Mods\\@ModA\\Addons\\ModA.pbo', 'P:\\Mods\\@ModB\\Addons\\ModB.pbo'],
  );

  // A mod of ours is asked about by its pbo and a third-party one by its folder, in the order the
  // list named them rather than ours-first.
  assert.deepEqual(
    launchPathsOf(
      target({
        run: 'both',
        configuredIn: 'F:\\Code\\Repo',
        launch: launch({ mods: ['@ModX', 'ModA'] }),
      }),
      [MOD_A],
      settings(),
    ),
    [
      'P:\\Mods\\@ModX',
      'P:\\Mods\\@ModA\\Addons\\ModA.pbo',
      `${MOD_A.root}\\server.cfg`,
      'F:\\Code\\Repo\\server.cfg',
      `${MOD_A.root}\\Missions\\ModA.chernarusplus`,
      `${SERVER_GAME}\\mpmissions\\dayzOffline.chernarusplus`,
    ],
  );
});

/** A mod whose manifest sits in its own root asks about one `server.cfg`, not the same one twice. */
test('the same server.cfg looked for twice is asked about once', () => {
  assert.deepEqual(
    launchPathsOf(
      target({ run: 'server', launch: launch({ mods: [], serverMods: ['ModA'] }) }),
      [MOD_A],
      settings(),
    ),
    [
      'P:\\Mods\\@ModA\\Addons\\ModA.pbo',
      `${MOD_A.root}\\server.cfg`,
      `${MOD_A.root}\\Missions\\ModA.chernarusplus`,
      `${SERVER_GAME}\\mpmissions\\dayzOffline.chernarusplus`,
    ],
  );
});

/**
 * A mod made yesterday keeps a `Missions\Global` and no mission of any world, and a server on the
 * layers alone loads a folder with no world in it: DayZ's own mission of the world goes under them.
 */
test('a mod with no mission of the world is launched on DayZ’s own, with its layers over it', () => {
  const vanilla = `${SERVER_GAME}\\mpmissions\\dayzOffline.chernarusplus`;
  const plan = launchPlanOf(
    input({
      target: target({ run: 'server' }),
      found: ['P:\\Mods\\@ModA\\Addons\\ModA.pbo', `${MOD_A.root}\\server.cfg`, vanilla],
    }),
  );
  const mission = `${RUN}\\missions\\ModA.chernarusplus`;

  assert.deepEqual(plan.refusals, []);
  assert.deepEqual(
    plan.copies.filter((copy) => copy.to === mission),
    [
      { from: vanilla, to: mission },
      { from: `${MOD_A.root}\\Missions\\Global`, to: mission },
      { from: `${MOD_A.root}\\Missions\\Dev`, to: mission },
    ],
  );
  assert.deepEqual(plan.warnings, [
    `ModA keeps no mission of its own for chernarusplus: nothing is at ${MOD_A.root}\\Missions\\` +
      `ModA.chernarusplus, so the server starts DayZ's own ${vanilla}, with the layers of Missions over it.`,
  ]);
});

test('a target naming a mod the workspace has not got starts nothing', () => {
  const plan = launchPlanOf(input({ mods: [MOD_B], target: target({ mod: 'ModA' }) }));

  assert.ok(
    plan.refusals.includes('Chernarus launches ModA, which is not a mod of this workspace.'),
    plan.refusals.join(' '),
  );
  assert.deepEqual(plan.processes, []);
});

test('an invalid workspace mod name creates no file-patching path and refuses the whole launch', () => {
  const unsafe = { ...MOD_A, name: '../Victim', modName: undefined };
  const plan = launchPlanOf(input({ mods: [unsafe] }));

  assert.ok(plan.refusals.some((refusal) => refusal.includes('cannot be file-patched')));
  assert.deepEqual(plan.filePatching.junctions, []);
  assert.deepEqual(plan.folders, []);
  assert.deepEqual(plan.processes, []);
  assert.ok(!launchPathsOf(input().target, [unsafe], settings()).some((path) => path.includes('Victim')));
});

test('a checked name belonging to another raw mod is refused before launch paths are made', () => {
  const mismatched = { ...MOD_A, name: 'ModB' };
  const plan = launchPlanOf(input({ mods: [mismatched] }));

  assert.ok(plan.refusals.some((refusal) => refusal.includes('no longer matches')));
  assert.deepEqual(plan.filePatching.junctions, []);
  assert.deepEqual(plan.processes, []);
});

test('an invalid but folder-safe workspace name is not probed as a third-party mod', () => {
  const invalid = { ...MOD_A, name: 'Bad-Mod', modName: undefined };
  const target_ = target({ mod: 'Bad-Mod', launch: launch({ mods: ['Bad-Mod'] }) });

  assert.deepEqual(launchPathsOf(target_, [invalid], settings()), []);
  assert.deepEqual(launchPlanOf(input({ target: target_, mods: [invalid] })).processes, []);
});

test('a loaded-mod traversal is reported and never becomes a path to probe or launch', () => {
  const target_ = target({ launch: launch({ mods: ['../Victim', 'A-Mod-With-Dashes'] }) });
  const plan = launchPlanOf(input({ target: target_ }));
  const paths = launchPathsOf(target_, [MOD_A], settings());

  assert.ok(plan.refusals.some((refusal) => refusal.includes('one Windows folder name')));
  assert.ok(!paths.some((path) => path.includes('Victim')));
  assert.ok(paths.includes('P:\\Mods\\@A-Mod-With-Dashes'));
  assert.deepEqual(plan.processes, []);
});

test('an empty loaded-mod reference is refused rather than silently omitted', () => {
  const target_ = target({ launch: launch({ mods: [''] }) });
  const plan = launchPlanOf(input({ target: target_ }));

  assert.ok(plan.refusals.some((refusal) => refusal.includes('needs one folder name')));
  assert.deepEqual(plan.processes, []);
});

test('a launch refuses when the work drive is not mounted, and starts nothing at all', () => {
  const plan = launchPlanOf(
    input({ drive: { letter: 'P:', source: 'F:\\Workdrive', at: '', state: 'unmounted' } }),
  );

  assert.deepEqual(plan.refusals, [
    'P: is not mounted, so the mods have no sources to patch from.',
  ]);
  assert.deepEqual(plan.processes, []);
  assert.deepEqual(plan.filePatching.junctions, []);
});

test('a launch refuses when no DayZ installation is set', () => {
  const plan = launchPlanOf(
    input({
      settings: settings({ dayz: '' }),
      game: {
        path: '',
        programs: {
          client: { root: '', name: 'DayZDiag_x64.exe', path: '', present: false },
          server: { root: '', name: 'DayZDiag_x64.exe', path: '', present: false },
        },
      },
    }),
  );

  assert.deepEqual(plan.refusals, [
    'No DayZ installation is set: fill in enfusion.dayz.path, which is otherwise read from the ' +
      'registry its installer wrote it to.',
  ]);
});

test('a launch refuses when the executable it would start is not there', () => {
  const plan = launchPlanOf(
    input({
      game: {
        programs: {
          client: { root: GAME, name: 'DayZDiag_x64.exe', path: DIAG, present: false },
        },
      },
    }),
  );

  assert.deepEqual(plan.refusals, [
    `${DIAG} is not there. File patching needs the diag build of the game, which comes with ` +
      'DayZ Tools; enfusion.dayz.executable names the one to start.',
  ]);
});

/**
 * The server a Release launch starts is a Steam application of its own, and a machine with the
 * client and not the server is the ordinary way round — so a client-only target still launches.
 */
test('a Release launch refuses over the DayZ Server it would start, and only where it starts one', () => {
  const missing = {
    programs: {
      server: {
        root: SERVER_GAME,
        name: 'DayZServer_x64.exe',
        path: RETAIL_SERVER,
        present: false,
      },
    },
  };

  assert.deepEqual(
    launchPlanOf(
      input({ build: 'Release', target: target({ run: 'both' }), game: missing }),
    ).refusals,
    [
      `${RETAIL_SERVER} is not there. DayZ Server is a Steam application of its own — install ` +
        'it, or name the folder it is in with enfusion.dayzServer.path.',
    ],
  );
  assert.deepEqual(
    launchPlanOf(input({ build: 'Release', game: missing })).refusals,
    [],
  );
});

test('a launch refuses when nobody said where the built mods are', () => {
  const plan = launchPlanOf(
    input({ target: target({ launch: launch({ modsDirectory: undefined }) }) }),
  );

  assert.deepEqual(plan.refusals, [
    'No mods directory is set: give mod.enf a "launch" block with a "modsDirectory", which is ' +
      'where the built mods are loaded from.',
  ]);
});

test('a quotation mark in what the manifest puts on a command line is refused', () => {
  const plan = launchPlanOf(
    input({ target: target({ launch: launch({ mods: ['@ModX" -connect=elsewhere'] }) }) }),
  );

  assert.ok(
    plan.refusals.includes(
      'mod.enf has a quotation mark in "@ModX" -connect=elsewhere", which no path can hold.',
    ),
    plan.refusals.join(' '),
  );
});

/** `-mod=` is one list joined with semicolons, and a semicolon in the mods directory splits it. */
test('a semicolon in the mods directory is refused before it splits every mod path', () => {
  const plan = launchPlanOf(
    input({ target: target({ launch: launch({ modsDirectory: 'D:\\Mods;old' }) }) }),
  );

  assert.match(plan.refusals.join(' '), /semicolon in its "modsDirectory", "D:\\Mods;old"/);
  assert.deepEqual(plan.processes, []);
});

/**
 * A `workspace.enf` owns the launch of every mod under it, so its targets belong to the file
 * rather than to the mods: read once, and listed once, however many mods obey them.
 */
test('the targets of a workspace file are listed once, not once per mod', () => {
  const block = launch({ targets: [named('Chernarus'), named('Sakhal')] });
  const targets = targetsOf([
    source({ mod: 'ModA', owner: '/f:/Code/Repo/workspace.enf', launch: block }),
    source({ mod: 'ModB', owner: '/f:/Code/Repo/workspace.enf', launch: block }),
  ]);

  assert.deepEqual(
    targets.map((target) => [target.id, target.mod]),
    [
      ['Chernarus', 'ModA'],
      ['Sakhal', 'ModA'],
    ],
  );
});

test('every mod configured by its own mod.enf brings its own targets', () => {
  const targets = targetsOf([
    source({
      mod: 'ModA',
      owner: '/f:/Code/Repo/ModA/mod.enf',
      launch: launch({ targets: [named('Chernarus')] }),
    }),
    source({
      mod: 'ModB',
      owner: '/f:/Code/Repo/ModB/mod.enf',
      launch: launch({ targets: [named('Sakhal')] }),
    }),
  ]);

  assert.deepEqual(
    targets.map((target) => [target.id, target.mod]),
    [
      ['Chernarus', 'ModA'],
      ['Sakhal', 'ModB'],
    ],
  );
});

/** Two mods each calling a target "Client" is ordinary; one of them winning the name silently is not. */
test('targets of the same name are told apart by the mod they belong to', () => {
  const targets = targetsOf([
    source({
      mod: 'ModA',
      owner: '/f:/Code/Repo/ModA/mod.enf',
      launch: launch({ targets: [named('Client')] }),
    }),
    source({
      mod: 'ModB',
      owner: '/f:/Code/Repo/ModB/mod.enf',
      launch: launch({ targets: [named('Client')] }),
    }),
  ]);

  assert.deepEqual(
    targets.map((target) => target.id),
    ['ModA: Client', 'ModB: Client'],
  );
  assert.equal(targetById(targets, 'ModB: Client')?.mod, 'ModB');
});

test('a target names the mod it launches, and defaults to the one that declared it', () => {
  const targets = targetsOf([
    source({
      mod: 'ModA',
      owner: '/f:/Code/Repo/ModA/mod.enf',
      launch: launch({ targets: [named('Chernarus'), { ...named('Map'), mod: 'ModB' }] }),
    }),
  ]);

  assert.deepEqual(
    targets.map((target) => target.mod),
    ['ModA', 'ModB'],
  );
});

test('a target inherits launch mods until it supplies either list itself', () => {
  const targets = targetsOf([
    source({
      launch: launch({
        mods: ['@ModX'],
        serverMods: ['@ModW'],
        targets: [
          named('Inherited'),
          { ...named('Own'), mods: [], serverMods: ['@TargetServer'] },
        ],
      }),
    }),
  ]);

  assert.deepEqual(
    targets.map((target) => [target.mods, target.serverMods]),
    [
      [['@ModX'], ['@ModW']],
      [[], ['@TargetServer']],
    ],
  );
});

test('the Experimental flag follows the target into the launch model', () => {
  const targets = targetsOf([
    source({ launch: launch({ targets: [{ ...named('Exp'), experimental: true }] }) }),
  ]);

  assert.equal(targets[0]?.experimental, true);
});

test('a mod with no manifest at all brings no targets', () => {
  assert.deepEqual(targetsOf([source({ owner: '', launch: launch({ targets: [named('X')] }) })]), []);
});

test('a configuration naming a target by its plain name still finds it', () => {
  const targets = targetsOf([
    source({ launch: launch({ targets: [named('Chernarus')] }) }),
  ]);

  assert.equal(targetById(targets, 'Chernarus')?.name, 'Chernarus');
  assert.equal(targetById(targets, 'Sakhal'), undefined);
});

function patching(over: Partial<Parameters<typeof filePatchingPlanOf>[0]> = {}): FilePatchingPlan {
  return filePatchingPlanOf({
    root: RUN,
    game: GAME,
    entries: [folder('Addons'), folder('sakhal'), file('steam_appid.txt')],
    mods: [MOD_A],
    present: new Map(),
    ...over,
  });
}

/** Everything in place unless a test says otherwise, `found` included: what is asked for is there. */
function input(
  over: Omit<Partial<LaunchInput>, 'game'> & {
    game?: Partial<Omit<LaunchInput['game'], 'programs'>> & {
      programs?: Partial<LaunchInput['game']['programs']>;
    };
  } = {},
): LaunchInput {
  const chosen = over.target ?? target();
  const mods = over.mods ?? [MOD_A];
  const build = over.build ?? 'Debug';

  return {
    target: chosen,
    build,
    mods,
    settings: settings(),
    drive: { letter: 'P:', source: 'F:\\Workdrive', at: 'F:\\Workdrive', state: 'mounted' },
    runRoot: RUN,
    present: new Map(),
    found: launchPathsOf(chosen, mods, over.settings ?? settings()),
    debugPorts: { client: 41000, server: 41001, client2: 41002 },
    loader: 'none',
    laid: [],
    user: 'dev',
    ...over,
    game: {
      path: GAME,
      entries: [folder('Addons'), folder('sakhal'), file('steam_appid.txt')],
      ...over.game,
      programs: {
        client: programs(build).client,
        server: programs(build).server,
        ...over.game?.programs,
      },
    },
  };
}

/** What the machine would resolve for that build, which is what a launch is planned against. */
function programs(build: GameBuild): LaunchInput['game']['programs'] {
  return build !== 'Release'
    ? {
        client: { root: GAME, name: 'DayZDiag_x64.exe', path: DIAG, present: true },
        server: { root: GAME, name: 'DayZDiag_x64.exe', path: DIAG, present: true },
      }
    : {
        client: { root: GAME, name: 'DayZ_x64.exe', path: RETAIL_CLIENT, present: true },
        server: { root: SERVER_GAME, name: 'DayZServer_x64.exe', path: RETAIL_SERVER, present: true },
      };
}

function target(over: Partial<LaunchTarget> = {}): LaunchTarget {
  const launch_ = over.launch ?? launch();

  return {
    id: 'Chernarus',
    name: 'Chernarus',
    mod: 'ModA',
    map: 'chernarusplus',
    run: 'client',
    experimental: false,
    mods: over.mods ?? launch_.mods,
    serverMods: over.serverMods ?? launch_.serverMods,
    serverConfig: undefined,
    launch: launch_,
    configuredIn: 'F:\\Code\\Repo\\ModA',
    configuredBy: 'mod.enf',
    ...over,
  };
}

/**
 * A launch loads what its lists name and nothing else, so the mod of the workspace every test is
 * about is named here rather than arriving on its own.
 */
function launch(over: Partial<Launch> = {}): Launch {
  return {
    modsDirectory: 'P:\\Mods',
    mods: ['ModA'],
    serverMods: [],
    targets: [],
    ...over,
  };
}

function source(over: Partial<TargetSource> = {}): TargetSource {
  return {
    mod: 'ModA',
    owner: '/f:/Code/Repo/ModA/mod.enf',
    configuredBy: 'mod.enf',
    configuredIn: 'F:\\Code\\Repo\\ModA',
    launch: launch(),
    ...over,
  };
}

function named(name: string): Target {
  return {
    name,
    mod: undefined,
    map: undefined,
    run: 'both',
    experimental: false,
    mods: undefined,
    serverMods: undefined,
    serverConfig: undefined,
  };
}

function settings(over: Partial<MachineSettings> = {}): MachineSettings {
  return {
    dayz: GAME,
    dayzExperimental: 'D:\\SteamLibrary\\steamapps\\common\\DayZ Exp',
    executable: '',
    loader: '',
    dayzServer: SERVER_GAME,
    dayzExperimentalServer: 'D:\\SteamLibrary\\steamapps\\common\\DayZ Server Exp',
    dayzTools: 'F:\\DayZ Tools',
    pboProject: 'C:\\Mikero\\bin\\pboProject.exe',
    signing: true,
    privateKey: '',
    workDrive: 'F:\\Workdrive',
    workDriveLetter: 'P:',
    filePatchingRoot: '',
    profiles: '',
    noPause: 1,
    secondClient: { account: '', sandboxie: '', steam: '' },
    builder: 'pboProject',
    ...over,
  };
}

/** A mod of one addon named after itself, which is the single-addon layout every test but one is. */
function mod(name: string, root: string): LaunchMod {
  return { name, modName: modNameOf(name), root, prefixRoot: `${root}\\${name}`, addons: [name] };
}

function folder(name: string): GameEntry {
  return { name, directory: true };
}

function file(name: string): GameEntry {
  return { name, directory: false };
}

/**
 * A listener held for a role nothing dials is a port taken for nothing — and the server's is 1001,
 * which a Workbench or another window's launch may be on.
 */
test('a launch listens for the script debugger of the roles it starts, and only under a diag build', () => {
  assert.deepEqual(scriptDebugRolesOf('client', 'Debug'), ['client']);
  assert.deepEqual(scriptDebugRolesOf('server', 'Grafted'), ['server']);
  assert.deepEqual(scriptDebugRolesOf('both', 'Debug'), ['server', 'client']);
  assert.deepEqual(scriptDebugRolesOf('client', 'Debug', ['client2']), ['client2']);

  for (const run of ['client', 'server', 'both'] as const) {
    assert.deepEqual(scriptDebugRolesOf(run, 'Release'), []);
    assert.deepEqual(scriptDebugRolesOf(run, 'Release', ['client2']), []);
  }
});
