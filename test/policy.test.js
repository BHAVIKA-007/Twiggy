import assert from 'node:assert/strict';
import test from 'node:test';
import {
  isDishAllowed,
  normalizeAllergen,
  normalizeDiet
} from '../src/services/policy.js';

const userWithDiet = (diet, allergens = []) => ({ diet, allergens });
const dish = (veg_type, jain_friendly = false, allergens = []) => ({
  veg_type,
  jain_friendly,
  allergens
});

test('diet normalization is case-insensitive and rejects unknown values', () => {
  assert.equal(normalizeDiet(' VEG '), 'veg');
  assert.equal(normalizeDiet('Jain'), 'jain');
  assert.equal(normalizeDiet('EggEtarian'), 'eggetarian');
  assert.equal(normalizeDiet('NONVEG'), 'nonveg');
  assert.equal(normalizeDiet('vegetarian'), 'veg');
  assert.equal(normalizeDiet('non-veg'), 'nonveg');
  assert.equal(normalizeDiet('eggitarian'), 'eggetarian');
  assert.equal(normalizeDiet('pescatarian'), null);
});

test('veg users can only receive veg dishes', () => {
  const user = userWithDiet('veg');

  assert.equal(isDishAllowed(user, dish('veg')), true);
  assert.equal(isDishAllowed(user, dish('egg')), false);
  assert.equal(isDishAllowed(user, dish('nonveg')), false);
});

test('jain users can only receive veg dishes marked jain-friendly', () => {
  const user = userWithDiet('jain');

  assert.equal(isDishAllowed(user, dish('veg', true)), true);
  assert.equal(isDishAllowed(user, dish('veg', false)), false);
  assert.equal(isDishAllowed(user, dish('egg', true)), false);
  assert.equal(isDishAllowed(user, dish('nonveg', true)), false);
});

test('eggetarian users can receive veg and egg dishes only', () => {
  const user = userWithDiet('eggetarian');

  assert.equal(isDishAllowed(user, dish('veg')), true);
  assert.equal(isDishAllowed(user, dish('egg')), true);
  assert.equal(isDishAllowed(user, dish('nonveg')), false);
});

test('nonveg users can receive every known dish type', () => {
  const user = userWithDiet('nonveg');

  assert.equal(isDishAllowed(user, dish('veg')), true);
  assert.equal(isDishAllowed(user, dish('egg')), true);
  assert.equal(isDishAllowed(user, dish('nonveg')), true);
});

test('all supported allergens are normalized and block matching dishes', () => {
  const allergens = [
    'dairy',
    'egg',
    'gluten',
    'peanut',
    'shellfish',
    'soy',
    'tree_nut'
  ];

  for (const allergen of allergens) {
    assert.equal(
      isDishAllowed(
        userWithDiet('nonveg', [allergen.toUpperCase()]),
        dish('nonveg', false, [allergen])
      ),
      false,
      `${allergen} must block the dish`
    );
  }
});

test('allergen normalization supports groundnut and peanut synonyms', () => {
  assert.equal(normalizeAllergen('GROUNDNUT'), 'peanut');
  assert.equal(normalizeAllergen('ground nuts'), 'peanut');
  assert.equal(normalizeAllergen('Peanuts'), 'peanut');
  assert.equal(normalizeAllergen('tree nuts'), 'tree_nut');
  assert.equal(normalizeAllergen('tree-nut'), 'tree_nut');
  assert.equal(normalizeAllergen('unknown allergen'), null);
  assert.equal(
    isDishAllowed(userWithDiet('veg', ['groundnut']), dish('veg', false, ['peanut'])),
    false
  );
});

test('unknown diets, allergens, dish types, and missing policy data fail closed', () => {
  assert.equal(isDishAllowed(userWithDiet('unknown'), dish('veg')), false);
  assert.equal(isDishAllowed(userWithDiet('veg', ['unknown']), dish('veg')), false);
  assert.equal(isDishAllowed(userWithDiet('veg'), dish('veg', false, ['unknown'])), false);
  assert.equal(isDishAllowed(userWithDiet('veg'), dish('mystery')), false);
  assert.equal(isDishAllowed(userWithDiet('veg'), { allergens: [] }), false);
  assert.equal(isDishAllowed(userWithDiet('veg', new Array(1)), dish('veg')), false);
  assert.equal(isDishAllowed(userWithDiet('veg'), { veg_type: 'veg' }), false);
  assert.equal(
    isDishAllowed(userWithDiet('veg'), {
      veg_type: 'veg',
      jain_friendly: false
    }),
    false
  );
  assert.equal(isDishAllowed({ diet: 'veg' }, dish('veg')), false);
});
