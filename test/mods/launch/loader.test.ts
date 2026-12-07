import assert from 'node:assert/strict';
import { test } from 'node:test';
import { heldLoaderOf } from '../../../src/mods/launch/loader';

const LAID = 'C:\\Games\\DayZ\\loader.dll';

/** The retail client runs BattlEye, so a loader that stays beside it is a launch that does not start. */
test('a loader that cannot be taken off refuses a Release launch and only warns a diag one', () => {
  const release = heldLoaderOf('Release', LAID, 'EBUSY');

  assert.equal(release.refused, true);
  assert.match(release.said, /could not be taken off \(EBUSY\), and the Release client would load it/);

  for (const build of ['Debug', 'Grafted'] as const) {
    const diag = heldLoaderOf(build, LAID, 'EBUSY');

    assert.equal(diag.refused, false);
    assert.match(diag.said, /so this launch loads it as well/);
  }
});
