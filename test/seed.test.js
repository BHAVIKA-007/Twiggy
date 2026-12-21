import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import Dish from '../src/models/dish.js';
import { validateRows } from '../src/seed.js';

const dishes = JSON.parse(
  await readFile(new URL('../data/twiggy_genie_v1/dishes.json', import.meta.url), 'utf8')
);

test('seed validation reports invalid and duplicate rows', async () => {
  const sample = dishes[0];
  const { accepted, rejected } = await validateRows(
    Dish,
    [
      { ...sample, id: 'TEST-DISH-1' },
      { ...sample, id: 'TEST-DISH-1' },
      { ...sample, id: 'TEST-DISH-2', name: undefined }
    ],
    'test-dishes.json'
  );

  assert.equal(accepted.length, 1);
  assert.equal(rejected.length, 2);
  assert.equal(rejected[0].reason, 'duplicate id within dataset');
  assert.equal(rejected[0].rowNumber, 2);
  assert.equal(rejected[1].id, 'TEST-DISH-2');
  assert.match(rejected[1].reason, /name/);
});
