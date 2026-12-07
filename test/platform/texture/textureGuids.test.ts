import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { compileFunction } from 'node:vm';
import { test } from 'node:test';
import { transformSync } from 'esbuild';
import { DEFAULT_TEXTURE_PROFILE } from '../../../src/mods/texture/textureConversion';
import type * as conversion from '../../../src/platform/texture/textureConversion';
import type { EddsConverter } from '../../../src/platform/texture/eddsConverter';

interface FakeUri {
  readonly scheme: 'file';
  readonly fsPath: string;
  readonly path: string;
  with(change: { readonly path: string }): FakeUri;
  toString(): string;
}

function fileUri(fsPath: string): FakeUri {
  return {
    scheme: 'file',
    fsPath,
    path: `/${fsPath}`,
    with: (change) => fileUri(change.path.replace(/^\//, '')),
    toString: () => `file:///${fsPath}`,
  };
}

const SOURCE = 'C:/mod/ModA/a.png';
const OUTPUT = 'C:/mod/ModA/a.edds';
const METADATA = 'C:/mod/ModA/a.edds.meta';

/**
 * The real loaders over a fake disk: one mod at C:/mod whose prefix root is ModA. Only VS Code,
 * the mod search and the converter are replaced, and the fake counts every scan for metadata.
 */
function loaders(files: readonly string[], modName = 'ModA') {
  let scans = 0;
  const manifest = '/C:/mod/mod.enf';
  const discovery = {
    mods: [{ name: modName, root: '/C:/mod', prefixRoot: '/C:/mod/ModA', manifest, addons: [] }],
    uris: new Map([[manifest, fileUri('C:/mod/mod.enf')]]),
    workspaces: new Map(),
  };
  const host = {
    Uri: { file: fileUri },
    FileType: { File: 1, Directory: 2 },
    RelativePattern: class { constructor(readonly base: string, readonly pattern: string) {} },
    workspace: {
      fs: {
        stat: (uri: FakeUri) => files.some((file) => path.resolve(file) === path.resolve(uri.fsPath))
          ? Promise.resolve({ type: 1, size: 1, mtime: 2 })
          : Promise.reject(new Error('ENOENT')),
      },
      findFiles: () => {
        scans += 1;
        return Promise.resolve([]);
      },
    },
  };
  const converter = {
    inspect: (_input: string, signal?: AbortSignal) => {
      signal?.throwIfAborted();
      return Promise.resolve({
        metadata: {
          guid: '0123456789ABCDEF', name: 'ModA/a.edds', sourceFile: 'a.png', sourceFormat: 'PNG',
          profile: DEFAULT_TEXTURE_PROFILE,
        },
      });
    },
  } as unknown as EddsConverter;
  const nodeRequire: (id: string) => unknown = createRequire(path.resolve('package.json'));
  const cache = new Map<string, Record<string, unknown>>();
  const load = (filename: string): Record<string, unknown> => {
    const cached = cache.get(filename);
    if (cached !== undefined) return cached;
    const module = { exports: {} as Record<string, unknown> };
    cache.set(filename, module.exports);
    const { code } = transformSync(readFileSync(filename, 'utf8'), { loader: 'ts', format: 'cjs' });
    const requireModule = (id: string): unknown => {
      if (id === 'vscode') return host;
      if (id === '../workspace') return { findMods: () => Promise.resolve(discovery) };
      if (id === './eddsConverter') return { EddsConverterError: class extends Error {} };
      return id.startsWith('.') ? load(path.resolve(path.dirname(filename), `${id}.ts`)) : nodeRequire(id);
    };
    const execute = compileFunction(code, ['require', 'module', 'exports']) as (
      requireModule: (id: string) => unknown,
      module: { exports: Record<string, unknown> },
      exports: Record<string, unknown>,
    ) => void;
    execute(requireModule, module, module.exports);
    cache.set(filename, module.exports);
    return module.exports;
  };
  const loaded = load(path.resolve('src/platform/texture/textureConversion.ts')) as unknown as typeof conversion;
  return {
    converter,
    scans: () => scans,
    loadTextureConversion: (signal?: AbortSignal) =>
      loaded.loadTextureConversion(fileUri(SOURCE) as never, converter, signal),
    loadTextureBatch: (signal?: AbortSignal) =>
      loaded.loadTextureBatch(fileUri(SOURCE) as never, [fileUri(SOURCE) as never], converter, signal),
    reconvertSourceOf: () => loaded.reconvertSourceOf(fileUri(OUTPUT) as never, converter),
  };
}

test('a texture that keeps its identity is planned without reading every GUID in the mod', async () => {
  const owned = loaders([SOURCE, OUTPUT, METADATA]);
  const plan = await owned.loadTextureConversion();
  assert.equal(plan.kind === 'ready' ? plan.action : plan.reason, 'reconvert');
  assert.equal((await owned.loadTextureBatch()).kind, 'ready');
  assert.deepEqual(await owned.reconvertSourceOf(), { kind: 'available', source: path.resolve(SOURCE) });
  assert.equal(owned.scans(), 0);
});

test('only a new registered identity reads the GUIDs already taken', async () => {
  const fresh = loaders([SOURCE]);
  const plan = await fresh.loadTextureConversion();
  assert.equal(plan.kind === 'ready' ? plan.identityAction : plan.reason, 'create');
  assert.equal(fresh.scans(), 1);
  assert.equal((await fresh.loadTextureBatch()).kind, 'ready');
  assert.equal(fresh.scans(), 2);
});

test('a load stopped by its editor rejects instead of planning from what it had read', async () => {
  const fresh = loaders([SOURCE, OUTPUT, METADATA]);
  const controller = new AbortController();
  controller.abort(new Error('closed'));
  await assert.rejects(fresh.loadTextureConversion(controller.signal), /closed/);
  await assert.rejects(fresh.loadTextureBatch(controller.signal), /closed/);
});

test('a registered texture is named after the mod its prefix root is linked as', async () => {
  // Folder ModA, linked as P:\ModAClient: the engine has no ModA/a.edds.
  const plan = await loaders([SOURCE], 'ModAClient').loadTextureConversion();
  assert.equal(plan.kind === 'ready' ? plan.identity?.name : plan.reason, 'ModAClient/a.edds');
});
