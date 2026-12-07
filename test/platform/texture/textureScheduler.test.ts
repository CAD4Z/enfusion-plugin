import assert from 'node:assert/strict';
import { test } from 'node:test';
import { TextureScheduler } from '../../../src/platform/texture/textureScheduler';

test('all texture work shares one slot and heavy work runs before a queued preview', async () => {
  const scheduler = new TextureScheduler();
  const order: string[] = [];
  let releaseInspect!: () => void;
  const inspect = scheduler.run('inspect', async () => {
    order.push('inspect:start');
    await new Promise<void>((resolve) => { releaseInspect = resolve; });
    order.push('inspect:end');
    return 'inspect';
  });
  const preview = scheduler.run('preview', () => {
    order.push('preview');
    return Promise.resolve('preview');
  });
  const convert = scheduler.run('convert', () => {
    order.push('convert');
    return Promise.resolve('convert');
  });

  await Promise.resolve();
  releaseInspect();
  assert.deepEqual(await Promise.all([inspect, preview, convert]), ['inspect', 'preview', 'convert']);
  assert.deepEqual(order, ['inspect:start', 'inspect:end', 'convert', 'preview']);
});

test('a preview stopped for conversion work runs again afterwards instead of failing', async () => {
  const scheduler = new TextureScheduler();
  const order: string[] = [];
  let attempts = 0;
  const preview = scheduler.run('preview', (signal) => {
    attempts += 1;
    order.push(`preview:${attempts}`);
    return attempts > 1
      ? Promise.resolve('pixels')
      : new Promise<string>((_resolve, reject) => {
          signal.addEventListener('abort', () => {
            reject(signal.reason instanceof Error ? signal.reason : new Error(String(signal.reason)));
          });
        });
  });
  const queued = scheduler.run('preview', () => {
    order.push('queued');
    return Promise.resolve('queued');
  });
  await Promise.resolve();

  const convert = scheduler.run('batch', () => {
    order.push('batch');
    return Promise.resolve('batch');
  });

  assert.deepEqual(await Promise.all([preview, queued, convert]), ['pixels', 'queued', 'batch']);
  assert.deepEqual(order, ['preview:1', 'batch', 'preview:2', 'queued']);
});

test('a stopped preview whose editor has since let go of it is not run again', async () => {
  const scheduler = new TextureScheduler();
  const controller = new AbortController();
  let attempts = 0;
  const preview = scheduler.run('preview', (signal) => {
    attempts += 1;
    return new Promise<string>((_resolve, reject) => {
      signal.addEventListener('abort', () => {
        controller.abort(new Error('closed'));
        reject(new Error('stopped'));
      });
    });
  }, controller.signal);
  await Promise.resolve();

  const convert = scheduler.run('convert', () => Promise.resolve('convert'));

  await assert.rejects(preview, /stopped/);
  assert.equal(await convert, 'convert');
  assert.equal(attempts, 1);
});

test('aborting queued preview removes it without consuming the slot', async () => {
  const scheduler = new TextureScheduler();
  let release!: () => void;
  const active = scheduler.run('convert', () => new Promise<void>((resolve) => { release = resolve; }));
  const controller = new AbortController();
  let ran = false;
  const preview = scheduler.run('preview', () => {
    ran = true;
    return Promise.resolve();
  }, controller.signal);

  controller.abort(new Error('superseded'));
  release();

  await active;
  await assert.rejects(preview, /superseded/);
  assert.equal(ran, false);
});
