import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  ADDON_BUILDER_INCLUDE,
  type BuildJob,
  type BuildPlan,
  type BuildSource,
  DEFAULT_EXCLUDE,
  buildPlanOf,
  jobsOf,
} from '../../../src/mods/build/build';
import type { MachineSettings } from '../../../src/mods/machine';
import { modNameOf, modNameProblemOf } from '../../../src/mods/modName';
import { modsFromScan } from '../../../src/mods/model';
import type { Link, LinkState } from '../../../src/mods/workDrive';

const TOOLS = 'F:\\DayZ Tools';
const PBOPROJECT = 'C:\\Mikero\\bin\\pboProject.exe';
const KEY = 'C:\\keys\\mykey.biprivatekey';
const MODS = 'P:\\Mods';

const MOD_A = link('ModA', 'F:\\Code\\ModA\\ModA');
const MOD_B = link('ModB', 'F:\\Code\\ModB\\ModB');

/**
 * The whole plan for the plainest case there is: one addon, one mod, a key set. Compared entire,
 * because what a build is worth checking for is the command line it will run and the file it will
 * judge itself by — not which functions were called on the way there.
 */
test('a single-addon mod comes out as pack, sign and the root files, in that order', () => {
  const plan = buildPlanOf([job()], settings());

  assert.deepEqual(plan, {
    refusals: [],
    warnings: [],
    steps: [
      {
        kind: 'pack',
        subject: 'ModA',
        what: 'Packing ModA',
        folders: ['P:\\Mods\\@ModA', 'P:\\Mods\\@ModA\\Addons', 'P:\\Mods\\@ModA\\Keys'],
        files: [],
        stale: [
          'P:\\Mods\\@ModA\\Addons\\ModA.pbo',
          'P:\\Mods\\@ModA\\Addons\\ModA.pbo.*.bisign',
        ],
        command:
          'start "pboProject" /wait /MIN "C:\\Mikero\\bin\\pboProject.exe" -P -R -W -K ' +
          '-Mod="P:\\Mods\\@ModA" "P:\\ModA" ' +
          `+X="${DEFAULT_EXCLUDE.join(',')}"`,
        pbo: 'P:\\Mods\\@ModA\\Addons\\ModA.pbo',
        log: { path: 'P:\\temp\\ModA.packing.log', appends: false },
        attempts: 2,
        pauseMs: 3000,
      },
      {
        kind: 'sign',
        subject: 'ModA',
        what: 'Signing ModA.pbo',
        program: 'F:\\DayZ Tools\\Bin\\DsUtils\\DSSignFile.exe',
        arguments: [KEY, 'P:\\Mods\\@ModA\\Addons\\ModA.pbo'],
      },
      {
        kind: 'copy',
        subject: 'ModA',
        what: 'Copying mod.cpp',
        from: 'F:\\Code\\ModA\\ModA\\mod.cpp',
        to: 'P:\\Mods\\@ModA\\mod.cpp',
      },
      {
        kind: 'copy',
        subject: 'ModA',
        what: 'Copying meta.cpp',
        from: 'F:\\Code\\ModA\\ModA\\meta.cpp',
        to: 'P:\\Mods\\@ModA\\meta.cpp',
      },
      {
        kind: 'copy',
        subject: 'ModA',
        what: 'Copying mykey.bikey',
        from: 'C:\\keys\\mykey.bikey',
        to: 'P:\\Mods\\@ModA\\Keys\\mykey.bikey',
        whenMissing:
          'There is no mykey.bikey beside the private key, so ModA went out signed and without ' +
          'the public key a server checks the signatures with. DSCreateKey.exe in DayZ Tools ' +
          'makes the two as a pair.',
      },
      {
        kind: 'tidy',
        subject: 'ModA',
        what: 'Tidying @ModA',
        addons: 'P:\\Mods\\@ModA\\Addons',
        packs: ['ModA'],
        keys: 'P:\\Mods\\@ModA\\Keys',
      },
    ],
  });
});

/** The one thing the console is for, and the one reason there is a shell in this at all. */
test('the builder is started in a console of its own, under a title of its own', () => {
  assert.ok(packOf(buildPlanOf([job()], settings())).command.startsWith('start "pboProject" /wait /MIN '));
  assert.ok(
    packOf(buildPlanOf([job()], settings({ builder: 'AddonBuilder' }))).command.startsWith(
      'start "AddonBuilder" /wait /MIN ',
    ),
  );
});

test('AddonBuilder is handed the addons folder, the prefix and the drive to count includes from', () => {
  const pack = packOf(buildPlanOf([job({ within: 'Scripts', addon: 'Scripts' })], settings({ builder: 'AddonBuilder' })));

  assert.equal(
    pack.command,
    'start "AddonBuilder" /wait /MIN "F:\\DayZ Tools\\Bin\\AddonBuilder\\AddonBuilder.exe" ' +
      '"P:\\ModA\\Scripts" "P:\\Mods\\@ModA\\Addons" -prefix="ModA\\Scripts" ' +
      '-project=P:\\ -temp="P:\\temp" -clear -include="P:\\temp\\AddonBuilder.include.lst"',
  );
  assert.equal(pack.pbo, 'P:\\Mods\\@ModA\\Addons\\Scripts.pbo');
});

/**
 * From the command line AddonBuilder packs only what Binarize makes, so without the list a mod
 * comes out with no scripts in it — and the build reports success. The option takes a file, which
 * is why the list is written by the step rather than put on the command line.
 */
test('AddonBuilder is handed the types to copy as they are, in a file written before it runs', () => {
  const pack = packOf(buildPlanOf([job()], settings({ builder: 'AddonBuilder' })));

  assert.deepEqual(pack.files, [
    { path: 'P:\\temp\\AddonBuilder.include.lst', content: ADDON_BUILDER_INCLUDE.join(';') },
  ]);
  assert.ok(pack.command.endsWith(' -include="P:\\temp\\AddonBuilder.include.lst"'), pack.command);
  for (const type of ['*.c', '*.layout', '*.csv']) {
    assert.ok(ADDON_BUILDER_INCLUDE.includes(type), type);
  }
});

/**
 * AddonBuilder packs whatever its folder of the addon under `temp` holds, and pboProject leaves a
 * copy of the whole addon there: a pbo that carried both configs and the source images is what
 * building without `-clear` came to.
 */
test('AddonBuilder empties its folder of the addon before it packs from it', () => {
  const command = packOf(buildPlanOf([job()], settings({ builder: 'AddonBuilder' }))).command;

  assert.ok(command.includes(' -clear '), command);
});

/**
 * A source model copied as it is would take the place of the one Binarize made of it, and a stale
 * `config.bin` the place of the config. A mod's own binary data is copied, under `*.dat`.
 */
test('AddonBuilder copies no model or config.bin as it is, and pboProject is written nothing at all', () => {
  assert.ok(!ADDON_BUILDER_INCLUDE.includes('*.p3d'));
  assert.ok(!ADDON_BUILDER_INCLUDE.includes('*.bin'));
  assert.ok(ADDON_BUILDER_INCLUDE.includes('*.dat'));
  assert.deepEqual(packOf(buildPlanOf([job()], settings())).files, []);
});

/**
 * `-exclude=` crashes AddonBuilder 1.0.240639 before it starts, with any list at all — its own
 * example one included. Passing one would fail every build of every mod that excludes anything,
 * which with a default list is every mod.
 */
test('AddonBuilder is handed no exclude list, because the option it takes one through crashes it', () => {
  const command = packOf(buildPlanOf([job()], settings({ builder: 'AddonBuilder' }))).command;

  assert.ok(!command.includes('-exclude'), command);
});

test('both builders keep their workings on the work drive, under the letter that is set', () => {
  const elsewhere = { ...job(), link: link('ModA', 'F:\\Code\\ModA\\ModA', 'linked', 'W:') };

  assert.equal(packOf(buildPlanOf([elsewhere], settings())).log.path, 'W:\\temp\\ModA.packing.log');

  const addonBuilder = packOf(buildPlanOf([elsewhere], settings({ builder: 'AddonBuilder' })));
  assert.ok(addonBuilder.command.includes('-project=W:\\ -temp="W:\\temp"'), addonBuilder.command);
  assert.equal(addonBuilder.files[0]?.path, 'W:\\temp\\AddonBuilder.include.lst');
});

/** Which log to read is a fact about the builder, and the runner should not have to know it. */
test('pboProject writes one log per addon, and AddonBuilder appends to one for everything', () => {
  assert.deepEqual(packOf(buildPlanOf([job()], settings())).log, {
    path: 'P:\\temp\\ModA.packing.log',
    appends: false,
  });

  assert.deepEqual(packOf(buildPlanOf([job()], settings({ builder: 'AddonBuilder' }))).log, {
    path: 'F:\\DayZ Tools\\Bin\\Logs\\AddonBuilder.User.rpt',
    appends: true,
  });
});

/** pboProject pointed at a folder that is not there packs nothing and says nothing about it. */
test('the folders of the built mod are made before the builder is let near them', () => {
  assert.deepEqual(packOf(buildPlanOf([job()], settings())).folders, [
    'P:\\Mods\\@ModA',
    'P:\\Mods\\@ModA\\Addons',
    'P:\\Mods\\@ModA\\Keys',
  ]);
});

/** Both builders answer 0 for a build that failed, so what is there afterwards has to be this run's. */
test('the old pbo and every signature of it come off before the builder runs', () => {
  assert.deepEqual(packOf(buildPlanOf([job()], settings())).stale, [
    'P:\\Mods\\@ModA\\Addons\\ModA.pbo',
    'P:\\Mods\\@ModA\\Addons\\ModA.pbo.*.bisign',
  ]);
});

test('a build that produced nothing is run once more, and never a third time', () => {
  const pack = packOf(buildPlanOf([job()], settings()));

  assert.equal(pack.attempts, 2);
  assert.ok(pack.pauseMs > 0, 'a second run with no wait would find the same handle held');
});

/**
 * The list is the developer's, and a builder that will not take it is worth being told about:
 * otherwise the pbo quietly carries what it was asked not to and nothing anywhere says so.
 */
test('AddonBuilder ignoring an exclude list is said out loud, and does not stop the build', () => {
  const plan = buildPlanOf([job({ exclude: ['*.psd'] })], settings({ builder: 'AddonBuilder' }));

  assert.equal(plan.refusals.length, 0);
  assert.equal(plan.steps.filter((step) => step.kind === 'pack').length, 1);
  assert.equal(plan.warnings.length, 1);
  assert.ok(plan.warnings[0]?.includes('ModA'), plan.warnings[0]);
});

test('a mod that excludes nothing has nothing taken from it, so there is nothing to warn about', () => {
  assert.deepEqual(buildPlanOf([job()], settings({ builder: 'AddonBuilder' })).warnings, []);
  assert.deepEqual(buildPlanOf([job({ exclude: ['*.psd'] })], settings()).warnings, []);
});

test('the manifest excludes what it names, and the default list is what it replaces', () => {
  const named = packOf(buildPlanOf([job({ exclude: ['*.psd', 'Workbench'] })], settings()));

  assert.ok(named.command.endsWith('+X="*.psd,Workbench"'), named.command);
  assert.ok(
    packOf(buildPlanOf([job()], settings())).command.endsWith(`+X="${DEFAULT_EXCLUDE.join(',')}"`),
  );
});

/**
 * Signing is on until it is turned off, so a build with no key is one that was asked for a
 * signature it has nothing to make. The pbo still comes out — an unsigned mod loads perfectly well
 * on the machine that packed it — and the one thing that would otherwise never be said is said,
 * because the next thing to notice is a server turning the mod away.
 */
test('signing on with no key packs anyway, copies no public key, and says the pbo went bare', () => {
  const plan = buildPlanOf([job()], settings({ privateKey: '' }));

  assert.deepEqual(plan.refusals, []);
  assert.deepEqual(
    plan.steps.map((step) => step.kind),
    ['pack', 'copy', 'copy', 'tidy'],
  );
  assert.equal(plan.warnings.length, 1);
  assert.ok(plan.warnings[0]?.includes('unsigned'), plan.warnings[0]);
});

/** An unsigned pbo somebody asked for is a pbo, and there is nothing about it worth a word. */
test('signing turned off leaves out the step, the public key and the complaint alike', () => {
  const plan = buildPlanOf([job()], settings({ signing: false }));

  assert.deepEqual(plan.refusals, []);
  assert.deepEqual(plan.warnings, []);
  assert.deepEqual(
    plan.steps.map((step) => step.kind),
    ['pack', 'copy', 'copy', 'tidy'],
  );
});

/** A key that is set and cannot be used would leave every pbo unsigned without saying so. */
test('a key with no DSSignFile to use it stops the build rather than quietly skipping the signing', () => {
  const plan = buildPlanOf([job()], settings({ dayzTools: '' }));

  assert.deepEqual(plan.steps, []);
  assert.equal(plan.refusals.length, 1);
  assert.ok(plan.refusals[0]?.reason.includes('DSSignFile'), plan.refusals[0]?.reason);
});

/** Nothing is going to run it, so a machine without it is a machine with nothing missing. */
test('signing turned off does not refuse over a DSSignFile the build has no use for', () => {
  const plan = buildPlanOf([job()], settings({ signing: false, dayzTools: '' }));

  assert.deepEqual(plan.refusals, []);
  assert.equal(plan.steps.filter((step) => step.kind === 'pack').length, 1);
});

test('a machine with no builder on it builds nothing, and says which one it wanted', () => {
  const missing = buildPlanOf([job()], settings({ pboProject: '' }));
  assert.deepEqual(missing.steps, []);
  assert.ok(missing.refusals[0]?.reason.includes('pboProject'), missing.refusals[0]?.reason);

  const other = buildPlanOf([job()], settings({ builder: 'AddonBuilder', dayzTools: '', privateKey: '' }));
  assert.ok(other.refusals[0]?.reason.includes('AddonBuilder'), other.refusals[0]?.reason);
});

/**
 * The refusal a mod that is not on the work drive gets is the sentence the panel was already
 * showing next to it, so pressing the button explains nothing new.
 */
test('a mod that is not on the work drive refuses to build, and names the path it is not at', () => {
  for (const [state, expected] of [
    ['unlinked', 'nothing is at P:\\ModA'],
    ['elsewhere', 'points at'],
    ['occupied', 'not a link'],
    ['unavailable', 'not mounted'],
  ] as const) {
    const plan = buildPlanOf([job({ link: link('ModA', 'F:\\Old', state) })], settings());

    assert.deepEqual(plan.steps, []);
    assert.equal(plan.refusals[0]?.subject, 'ModA');
    assert.ok(plan.refusals[0]?.reason.includes(expected), `${state}: ${plan.refusals[0]?.reason}`);
  }
});

test('a mod with nowhere to build to refuses, and names the file that should have said where', () => {
  const plan = buildPlanOf([job({ modsDirectory: '  ' })], settings());

  assert.deepEqual(plan.steps, []);
  assert.ok(plan.refusals[0]?.reason.includes('workspace.enf'), plan.refusals[0]?.reason);
});

test('an invalid mod name produces a refusal and no path-derived build step', () => {
  const unsafe = job({ link: link('../Victim', 'F:\\Victim', 'invalid') });
  const plan = buildPlanOf([unsafe, job()], settings({ privateKey: '' }));

  assert.equal(plan.refusals[0]?.subject, '../Victim');
  assert.match(plan.refusals[0]?.reason ?? '', /letters, digits and underscores/);
  assert.ok(!plan.steps.some((step) => JSON.stringify(step).includes('Victim')));
  assert.ok(plan.steps.some((step) => step.subject === 'ModA'));
});

test('a checked name belonging to another raw mod is refused before build paths are made', () => {
  const mismatched = job({ link: { ...MOD_A, name: 'ModB' } });
  const plan = buildPlanOf([mismatched], settings());

  assert.deepEqual(plan.steps, []);
  assert.match(plan.refusals[0]?.reason ?? '', /cannot be used/);
});

/**
 * Everything the manifest contributes ends up inside quotes on a command line, and a manifest
 * comes out of whatever repository was opened. Windows has no path and no mask with a quotation
 * mark in it, so refusing one costs nothing and closes the one way a file could end the quoting
 * and start a command of its own.
 */
test('a quotation mark in what goes on the command line is refused rather than quoted', () => {
  for (const job_ of [job({ modsDirectory: 'P:\\Mods" & calc & "' }), job({ exclude: ['a" & calc'] })]) {
    const plan = buildPlanOf([job_], settings());

    assert.deepEqual(plan.steps, []);
    assert.ok(plan.refusals[0]?.reason.includes('quotation mark'), plan.refusals[0]?.reason);
  }
});

/** A `.enf` is text under git: an absolute mods directory is only ever right on one machine. */
test('a relative mods directory is counted from the file that set it, an absolute one is not', () => {
  assert.equal(
    packOf(buildPlanOf([job({ modsDirectory: '..\\builds' })], settings())).pbo,
    'F:\\Code\\..\\builds\\@ModA\\Addons\\ModA.pbo',
  );
  assert.equal(
    packOf(buildPlanOf([job({ modsDirectory: 'D:/Mods' })], settings())).pbo,
    'D:\\Mods\\@ModA\\Addons\\ModA.pbo',
  );
});

/** One mod refusing is not a reason to leave the others unbuilt. */
test('the mods that can be built are, and the one that cannot is reported beside them', () => {
  const plan = buildPlanOf(
    [job(), job({ link: { ...MOD_B, state: 'unlinked', at: '' }, addon: 'ModB' })],
    settings({ privateKey: '' }),
  );

  assert.deepEqual(
    plan.steps.filter((step) => step.kind === 'pack').map((step) => step.subject),
    ['ModA'],
  );
  assert.deepEqual(
    plan.refusals.map((refusal) => refusal.subject),
    ['ModB'],
  );
});

/**
 * Two mods of one name share the one `P:\<Name>`, and only the first of them has it — the second
 * is refused. Counting "the last addon of this mod" over the refused one as well would hang the
 * root files off an addon that is not being built, and lose them.
 */
test('the root files of a mod are copied even where a mod of the same name was refused after it', () => {
  const twin = job({ link: { ...MOD_A, prefixRoot: '/f:/Other/ModA', state: 'elsewhere' } });
  const plan = buildPlanOf([job(), twin], settings({ privateKey: '' }));

  assert.deepEqual(
    plan.steps.map((step) => [step.kind, step.what]),
    [
      ['pack', 'Packing ModA'],
      ['copy', 'Copying mod.cpp'],
      ['copy', 'Copying meta.cpp'],
      ['tidy', 'Tidying @ModA'],
    ],
  );
  assert.equal(plan.refusals.length, 1);
});

/**
 * The root files belong to the mod. Copying them after every addon would be three copies of the
 * same file for a mod of three pbo, and hanging them off one addon would lose them when that
 * addon is the one that fails.
 */
test('a mod of several addons packs each one and copies its root files once, at the end', () => {
  const plan = buildPlanOf(
    [
      job({ addon: 'Scripts', within: 'Scripts' }),
      job({ addon: 'Data', within: 'Data' }),
    ],
    settings({ privateKey: '' }),
  );

  assert.deepEqual(
    plan.steps.map((step) => [step.kind, step.subject]),
    [
      ['pack', 'ModA\\Scripts'],
      ['pack', 'ModA\\Data'],
      ['copy', 'ModA'],
      ['copy', 'ModA'],
      ['tidy', 'ModA'],
    ],
  );
});

/**
 * What the built mod's `Addons` is to hold is every pbo of the mod, not only the ones this build
 * packs: building one addon takes out what a renamed one left, and leaves its siblings alone.
 */
test('the built mod is tidied after one addon as well, and keeps every pbo the mod packs into', () => {
  const mods = modsFromScan({
    manifests: ['/w/ModA/mod.enf'],
    configs: [
      { path: '/w/ModA/ModA/Scripts/config.cpp', source: config({ patch: 'ModA_Scripts', dir: 'ModA' }) },
      { path: '/w/ModA/ModA/Data/config.cpp', source: config({ patch: 'ModA_Data' }) },
    ],
  });
  const only = mods[0];
  assert.ok(only !== undefined);

  const jobs = jobsOf([
    { mod: only, link: MOD_A, modsDirectory: MODS, exclude: [], configuredIn: 'F:\\Code', configuredBy: 'mod.enf' },
  ]);
  const scripts = jobs.filter((made) => made.addon === 'Scripts');
  const tidy = buildPlanOf(scripts, settings()).steps.at(-1);

  assert.equal(tidy?.kind, 'tidy');
  assert.deepEqual([...tidy.packs].sort(), ['Data', 'Scripts']);
  assert.equal(tidy.addons, 'P:\\Mods\\@ModA\\Addons');
  assert.equal(tidy.keys, 'P:\\Mods\\@ModA\\Keys');
});

/** A single-addon mod packs into the pbo of its name, which is what its tidy keeps. */
test('a single-addon mod keeps the pbo named after the mod, not after its folder', () => {
  const mods = modsFromScan({
    manifests: ['/w/Repo/mod.enf'],
    configs: [{ path: '/w/Repo/client/config.cpp', source: config({ patch: 'ModC', dir: 'ModC' }) }],
    declared: new Map([['/w/Repo/mod.enf', 'ModC']]),
  });
  const only = mods[0];
  assert.ok(only !== undefined);

  const jobs = jobsOf([
    {
      mod: only,
      link: link('ModC', 'F:\\Code\\Repo\\client'),
      modsDirectory: MODS,
      exclude: [],
      configuredIn: 'F:\\Code',
      configuredBy: 'mod.enf',
    },
  ]);

  assert.equal(only.prefixRoot, '/w/Repo/client');
  assert.deepEqual(jobs[0]?.packs, ['ModC']);
});

/**
 * The order is the graph's, all the way from the `config.cpp` files a scan found: ModA before
 * the mod that requires it, and inside that mod the addon that is required before the one that
 * requires it. Nothing about the order is decided by the build.
 */
test('the addons of a workspace are built in the order the requiredAddons graph puts them', () => {
  const mods = modsFromScan({
    manifests: ['/w/ModB/mod.enf', '/w/ModA/mod.enf'],
    configs: [
      {
        path: '/w/ModB/ModB/config.cpp',
        source: config({ patch: 'ModB', requires: ['ModA_Scripts'], dir: 'ModB' }),
      },
      {
        path: '/w/ModA/ModA/Data/config.cpp',
        source: config({ patch: 'ModA_Data', requires: ['ModA_Scripts'] }),
      },
      {
        path: '/w/ModA/ModA/Scripts/config.cpp',
        source: config({ patch: 'ModA_Scripts', dir: 'ModA' }),
      },
    ],
  });

  const sources: BuildSource[] = mods.map((mod) => ({
    mod,
    link: link(mod.name, `F:\\Code\\${mod.name}\\${mod.name}`),
    modsDirectory: MODS,
    exclude: [],
    configuredIn: 'F:\\Code',
    configuredBy: 'workspace.enf',
  }));

  const plan = buildPlanOf(jobsOf(sources), settings({ privateKey: '' }));

  assert.deepEqual(
    plan.steps.filter((step) => step.kind === 'pack').map((step) => step.subject),
    ['ModA\\Scripts', 'ModA\\Data', 'ModB'],
  );
});

/** The layout is read off the tree, and it is the whole of what a command line differs by. */
test('a single-addon mod is packed from the prefix root and a multi-addon one from below it', () => {
  const mods = modsFromScan({
    manifests: ['/w/ModA/mod.enf'],
    configs: [
      {
        path: '/w/ModA/ModA/config.cpp',
        source: config({ patch: 'ModA', dir: 'ModA' }),
      },
    ],
  });

  const only = mods[0];
  assert.ok(only !== undefined);

  const jobs = jobsOf([
    {
      mod: only,
      link: MOD_A,
      modsDirectory: MODS,
      exclude: [],
      configuredIn: 'F:\\Code',
      configuredBy: 'mod.enf',
    },
  ]);

  assert.deepEqual(
    jobs.map((made) => [made.addon, made.within]),
    [['ModA', '']],
  );
});

/**
 * The one place the addon's folder name and the pbo's part company. A single-addon mod is packed
 * by pointing the builder at the prefix root itself, and the prefix root sits on the drive under
 * the mod's name — so the pbo, the log and the signature all go by that name, whatever the folder
 * on disk is called. Looking for the folder's name afterwards would call a build that worked a
 * build that failed.
 */
test('a mod whose folder is not its name packs into a pbo named after the mod', () => {
  const client = link('ModC', 'F:\\Code\\Repo\\client');
  const plan = buildPlanOf([job({ link: client, addon: 'client', within: '' })], settings());
  const pack = plan.steps[0];

  assert.equal(pack?.kind, 'pack');
  assert.equal(pack.pbo, 'P:\\Mods\\@ModC\\Addons\\ModC.pbo');
  assert.equal(pack.log.path, 'P:\\temp\\ModC.packing.log');
  assert.ok(pack.command.includes('"P:\\ModC"'));
  assert.equal(plan.steps[1]?.what, 'Signing ModC.pbo');
});

/** A multi-addon mod is pointed at the addon, so there the pbo is the addon's folder after all. */
test('an addon inside the prefix root packs into a pbo named after its own folder', () => {
  const plan = buildPlanOf([job({ addon: 'Scripts', within: 'Scripts' })], settings());
  const pack = plan.steps[0];

  assert.equal(pack?.kind, 'pack');
  assert.equal(pack.pbo, 'P:\\Mods\\@ModA\\Addons\\Scripts.pbo');
  assert.equal(pack.log.path, 'P:\\temp\\Scripts.packing.log');
});

function job(over: Partial<BuildJob> = {}): BuildJob {
  return {
    link: MOD_A,
    addon: 'ModA',
    within: '',
    modsDirectory: MODS,
    configuredIn: 'F:\\Code',
    configuredBy: 'workspace.enf',
    exclude: [],
    packs: ['ModA'],
    ...over,
  };
}

function settings(over: Partial<MachineSettings> = {}): MachineSettings {
  return {
    dayz: 'F:\\DayZ',
    dayzExperimental: 'F:\\DayZ Exp',
    executable: '',
    loader: '',
    dayzServer: '',
    dayzExperimentalServer: '',
    dayzTools: TOOLS,
    pboProject: PBOPROJECT,
    signing: true,
    privateKey: KEY,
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

function link(name: string, target: string, state: LinkState = 'linked', letter = 'P:'): Link {
  const modName = state === 'invalid' ? undefined : modNameOf(name);

  return {
    prefixRoot: `/f:/Code/${name}/${name}`,
    name,
    modName,
    path: modName === undefined ? '' : `${letter}\\${name}`,
    target,
    at: state === 'linked' ? target : state === 'elsewhere' ? 'D:\\Somewhere' : '',
    problem: modName === undefined ? modNameProblemOf(name) : undefined,
    state,
  };
}


/** The one pack step of a plan that has exactly one, which most of these do. */
function packOf(plan: BuildPlan) {
  const pack = plan.steps.find((step) => step.kind === 'pack');
  assert.ok(pack !== undefined, `no pack step: ${JSON.stringify(plan.refusals)}`);

  return pack;
}

/** A `config.cpp` in the shape a real one is written in, with only the parts the model reads. */
function config({
  patch,
  requires = [],
  dir,
}: {
  patch: string;
  requires?: string[];
  dir?: string;
}): string {
  const required = requires.map((addon) => `"${addon}"`).join(', ');
  const patches = `class CfgPatches { class ${patch} { requiredAddons[] = {${required}}; }; };`;
  const declaration =
    dir === undefined ? '' : `class CfgMods { class ${patch} { dir = "${dir}"; }; };`;

  return `${patches}\n${declaration}`;
}
