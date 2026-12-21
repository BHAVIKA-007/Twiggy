import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { connectDB } from '../src/db.js';
import Dish from '../src/models/dish.js';
import Restaurant from '../src/models/restaurant.js';

const restaurants = JSON.parse(
  await readFile(new URL('../data/twiggy_genie_v1/restaurants.json', import.meta.url), 'utf8')
);
const dishes = JSON.parse(
  await readFile(new URL('../data/twiggy_genie_v1/dishes.json', import.meta.url), 'utf8')
);

async function assertDatasetMapsToModel(Model, datasetRows, label) {
  const datasetFields = Object.keys(datasetRows[0]).sort();
  const modelFields = Object.keys(Model.schema.paths)
    .filter((field) => field !== '_id' && field !== '__v')
    .sort();

  assert.deepEqual(modelFields, datasetFields, `${label} fields must match the dataset`);

  for (const [index, row] of datasetRows.entries()) {
    assert.deepEqual(
      Object.keys(row).sort(),
      datasetFields,
      `${label} row ${index} must have the complete dataset shape`
    );

    for (const [field, value] of Object.entries(row)) {
      const path = Model.schema.path(field);
      const expectedType = Array.isArray(value)
        ? 'Array'
        : typeof value === 'string'
          ? 'String'
          : typeof value === 'boolean'
            ? 'Boolean'
            : typeof value === 'number'
              ? 'Number'
              : null;

      assert.equal(path.instance, expectedType, `${label}.${field} type`);
      if (Array.isArray(value)) {
        assert.equal(
          path.getEmbeddedSchemaType().instance,
          'String',
          `${label}.${field} element type`
        );
      }
    }

    await new Model(row).validate();
  }
}

test('restaurant model maps and validates every dataset row', async () => {
  await assertDatasetMapsToModel(Restaurant, restaurants, 'restaurant');
});

test('dish model maps and validates every dataset row', async () => {
  await assertDatasetMapsToModel(Dish, dishes, 'dish');
});

test('connectDB requires a MongoDB URI', () => {
  assert.throws(() => connectDB(''), /MONGODB_URI is required/);
});
