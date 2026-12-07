/**
 * The two schemas say the same thing about the launch block, because a relative `$ref` between two
 * schema files contributed by an extension does not resolve — the editor loses the base URI and
 * goes looking for `file:///./<name>`. Duplication that nothing checks is duplication that drifts,
 * so this is the check: the blocks have to stay byte-for-byte the same idea.
 *
 * It reads the files from the package root rather than importing them; `npm test` starts there.
 */

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { MAP_PATTERN } from '../src/mods/launch/launch';
import {
  MOD_NAME_PATTERN,
  WINDOWS_RESERVED_NAME_PATTERN,
  WORK_DRIVE_RESERVED_NAME_PATTERN,
} from '../src/mods/modName';

function schema(name: string): Record<string, unknown> {
  return JSON.parse(readFileSync(join(process.cwd(), 'schemas', name), 'utf8')) as Record<
    string,
    unknown
  >;
}

const mod = schema('mod.enf.schema.json');
const workspace = schema('workspace.enf.schema.json');

test('both schemas describe the launch block the same way', () => {
  assert.deepEqual(workspace.definitions, mod.definitions);
});

test('both schemas let a file point an editor at the schema it is written against', () => {
  for (const [name, root] of [
    ['mod.enf', mod],
    ['workspace.enf', workspace],
  ] as const) {
    const properties = root.properties as Record<string, unknown>;

    assert.ok(properties.$schema, `${name} has no $schema property`);
    assert.equal(root.additionalProperties, false, `${name} accepts fields nobody declared`);
  }
});

test('the mod schema uses the same name grammar as every operation', () => {
  const properties = mod.properties as Record<string, Record<string, unknown>>;
  const reserved = (properties.name?.not as { anyOf?: { pattern?: string }[] } | undefined)?.anyOf;

  assert.equal(properties.name?.pattern, MOD_NAME_PATTERN);
  assert.deepEqual(
    reserved?.map((alternative) => alternative.pattern),
    [WINDOWS_RESERVED_NAME_PATTERN, WORK_DRIVE_RESERVED_NAME_PATTERN],
  );
});

test('the schemas name a map the way a launch accepts one', () => {
  const definitions = mod.definitions as Record<string, Record<string, Record<string, Record<string, unknown>>>>;

  assert.equal(definitions.target?.properties?.map?.pattern, MAP_PATTERN);
});
