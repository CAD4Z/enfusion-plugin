import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { compileFunction } from 'node:vm';
import { test } from 'node:test';
import { transformSync } from 'esbuild';
import type * as vscode from 'vscode';
import type { EddsConverter } from '../../../src/platform/texture/eddsConverter';
import type { TextureEditor } from '../../../src/view/texture/textureEditor';
import type { TextureRequest } from '../../../src/webview/texture/textureProtocol';

type Listener = () => void;

// The real preview callbacks on Node; only VS Code and the converter adapters are replaced.
function previewHarness() {
  const uri = { scheme: 'file', fsPath: 'C:/mod/ModA/a.edds', path: '/C:/mod/ModA/a.edds' } as vscode.Uri;
  let message: (request: TextureRequest) => void = () => { throw new Error('No editor'); };
  let dispose: () => void = () => { throw new Error('No editor'); };
  const watched: Record<'create' | 'change' | 'delete', Listener[]> = { create: [], change: [], delete: [] };
  let inspections = 0;
  const disposable = { dispose() { /* Nothing is held. */ } };
  const on = (kind: keyof typeof watched) => (listener: Listener) => {
    watched[kind].push(listener);
    return disposable;
  };
  const panel = {
    webview: {
      options: {},
      html: '',
      cspSource: 'csp',
      asWebviewUri: (value: unknown) => value,
      postMessage: () => Promise.resolve(true),
      onDidReceiveMessage: (listener: typeof message) => {
        message = listener;
        return disposable;
      },
    },
    onDidDispose: (listener: () => void) => { dispose = listener; },
  };
  const host = {
    Uri: { joinPath: () => ({ toString: () => 'asset' }) },
    RelativePattern: class { constructor(readonly base: unknown, readonly pattern: string) {} },
    Disposable: { from: () => disposable },
    workspace: {
      createFileSystemWatcher: () => ({
        ...disposable, onDidCreate: on('create'), onDidChange: on('change'), onDidDelete: on('delete'),
      }),
    },
  };
  const converter = {
    inspect: () => {
      inspections += 1;
      return Promise.reject(new Error('The EDDS could not be read.'));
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
      if (id.endsWith('/platform/texture/eddsConverter')) return { EddsConverter: class {} };
      if (id.endsWith('/platform/texture/textureConversion')) {
        return { reconvertSourceOf: () => Promise.resolve({ kind: 'refused', reason: 'No metadata.' }) };
      }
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
  const Editor = load(path.resolve('src/view/texture/textureEditor.ts')).TextureEditor as typeof TextureEditor;
  const editor = new Editor(uri, converter, { error() { /* Expected failures stay in the fixture. */ } } as never);
  editor.resolveCustomEditor(
    editor.openCustomDocument(uri, {} as vscode.CustomDocumentOpenContext, {} as vscode.CancellationToken),
    panel as unknown as vscode.WebviewPanel,
    { onCancellationRequested: () => disposable } as unknown as vscode.CancellationToken,
  );
  return {
    inspections: () => inspections,
    fire: (kind: keyof typeof watched) => { for (const listener of watched[kind]) listener(); },
    send: (request: TextureRequest) => message(request),
    close: () => dispose(),
  };
}

test('a preview of a deleted EDDS reads it again when the file comes back', { skip: process.platform !== 'win32' }, async () => {
  const preview = previewHarness();
  preview.send({ type: 'ready' });
  await delay(0);
  assert.equal(preview.inspections(), 1);

  preview.fire('delete');
  await delay(400);
  assert.equal(preview.inspections(), 2);

  preview.fire('create');
  await delay(400);
  assert.equal(preview.inspections(), 3);
  preview.close();
});
