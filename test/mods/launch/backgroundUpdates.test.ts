import assert from 'node:assert/strict';
import { test } from 'node:test';
import { backgroundUpdatesOf, backgroundUpdatesPathOf } from '../../../src/mods/launch/backgroundUpdates';

test('background updates use the named player profile and Windows account file', () => {
  assert.equal(
    backgroundUpdatesPathOf('P:\\Profiles\\ModA\\client2', 'dev', 'SurvivorB'),
    'P:\\Profiles\\ModA\\client2\\Users\\SurvivorB\\dev_settings.DayZProfile',
  );
});

test('each background mode replaces stale entries and preserves unrelated profile bytes', () => {
  const profile = 'volumeMusic=3;\r\npauseMode=2;\r\n\tPAUSEMODE=1;\r\ncustom="\xff";\r\n';
  for (const mode of [0, 1, 2] as const) {
    const expected = `volumeMusic=3;\r\ncustom="\xff";\r\npauseMode=${mode};\r\n`;
    assert.equal(backgroundUpdatesOf(profile, mode), expected);
    assert.equal(backgroundUpdatesOf(expected, mode), expected);
  }
  assert.equal(backgroundUpdatesOf('', 0), 'pauseMode=0;\r\n');
  assert.equal(backgroundUpdatesOf('volumeMusic=3;\n', 2), 'volumeMusic=3;\npauseMode=2;\n');
});
