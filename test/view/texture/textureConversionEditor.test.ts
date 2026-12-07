import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { setImmediate } from 'node:timers/promises';
import { compileFunction } from 'node:vm';
import { test } from 'node:test';
import { transformSync } from 'esbuild';
import type * as vscode from 'vscode';
import { textureConversionPlanOf } from '../../../src/mods/texture/textureConversion';
import type { EddsConverter } from '../../../src/platform/texture/eddsConverter';
import type { TextureConversionEditor } from '../../../src/view/texture/textureConversionEditor';
import type {
  TextureAuthoringRequest,
  TextureAuthoringStateMessage,
} from '../../../src/webview/texture/textureConversionProtocol';
import { cubeRendering } from '../../fixtures/textureRendering';

// The real editor callbacks and reducer on Node; only VS Code and the I/O adapters are replaced.
function editorHarness() {
  const uri = { scheme: 'file', fsPath: 'C:/mod/ModA/a.png', path: '/C:/mod/ModA/a.png' } as vscode.Uri;
  const plan = textureConversionPlanOf({
    source: uri.fsPath,
    roots: [{ root: 'C:/mod', prefixRoot: 'C:/mod/ModA', name: 'ModA' }],
    sourceRevision: { size: 1, modified: 2 },
    metadata: { kind: 'missing' },
    newGuid: '0123456789ABCDEF',
    occupiedGuids: [],
  });
  let message: (request: TextureAuthoringRequest) => void = () => { throw new Error('No editor'); };
  let dispose: () => void = () => { throw new Error('No editor'); };
  let finishLoad: (value: typeof plan) => void = () => { throw new Error('No pending load'); };
  let holdLoad = false;
  let renders = 0;
  const messages: TextureAuthoringStateMessage[] = [];
  const disposable = { dispose() { /* Nothing is held. */ } };
  const panel = {
    webview: {
      options: {},
      html: '',
      cspSource: 'csp',
      asWebviewUri: (value: unknown) => value,
      postMessage: (value: TextureAuthoringStateMessage) => { messages.push(value); return Promise.resolve(true); },
      onDidReceiveMessage: (listener: typeof message) => {
        message = listener;
        return disposable;
      },
    },
    onDidDispose: (listener: () => void) => { dispose = listener; },
  };
  const watcher = { ...disposable, onDidChange: () => disposable, onDidCreate: () => disposable, onDidDelete: () => disposable };
  const host = {
    Uri: { joinPath: () => ({ toString: () => 'asset' }) },
    RelativePattern: class { constructor(readonly base: string, readonly pattern: string) {} },
    Disposable: { from: () => disposable },
    workspace: { createFileSystemWatcher: () => watcher },
  };
  const adapter = {
    loadTextureConversion: () => holdLoad
      ? new Promise<typeof plan>((resolve) => { finishLoad = resolve; })
      : Promise.resolve(plan),
    renderTextureDraft: () => {
      renders += 1;
      return Promise.resolve(cubeRendering());
    },
  };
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
      if (id.endsWith('/platform/texture/textureConversion')) return adapter;
      if (id.endsWith('/platform/texture/eddsConverter')) return { EddsConverter: class {} };
      if (id.endsWith('/platform/workspace')) return {};
      if (id === './textureBatchEditor') return { TextureBatchEditor: class {} };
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
  const Editor = load(path.resolve('src/view/texture/textureConversionEditor.ts'))
    .TextureConversionEditor as typeof TextureConversionEditor;
  const editor = new Editor(uri, uri, {} as EddsConverter, {
    error() { /* Expected failures stay in the fixture. */ },
  } as unknown as vscode.LogOutputChannel);
  editor.resolveCustomEditor(
    editor.openCustomDocument(uri),
    panel as unknown as vscode.WebviewPanel,
    { onCancellationRequested: () => disposable } as unknown as vscode.CancellationToken,
  );
  return {
    messages,
    renders: () => renders,
    send: (request: TextureAuthoringRequest) => message(request),
    close: () => dispose(),
    hold: () => { holdLoad = true; },
    finish: () => finishLoad(plan),
  };
}

test('closing during the load never renders a draft afterwards', async () => {
  const editor = editorHarness();
  editor.hold();
  editor.send({ type: 'ready' });
  editor.close();
  editor.finish();
  await setImmediate();
  assert.equal(editor.renders(), 0);
});

test('an open editor renders the draft its load settles on', async () => {
  const editor = editorHarness();
  editor.send({ type: 'ready' });
  await setImmediate();
  assert.equal(editor.renders(), process.platform === 'win32' ? 1 : 0);
  editor.close();
});

test('a number the profile refuses is answered with the profile, so the box shows what is kept', async () => {
  const editor = editorHarness();
  editor.send({ type: 'ready' });
  await setImmediate();
  const before = editor.messages.length;
  editor.send({ type: 'change-threshold', value: 150 });
  editor.send({ type: 'change-remove-mips', value: 2.5 });
  const answers = editor.messages.slice(before);
  assert.equal(answers.length, 2);
  for (const { state } of answers) {
    const profile = state.kind === 'authoring' ? state.draft : undefined;
    assert.equal(profile?.CompressTreshold ?? 80, 80);
    assert.equal(profile?.RemoveMips ?? 0, 0);
  }
  editor.close();
});
