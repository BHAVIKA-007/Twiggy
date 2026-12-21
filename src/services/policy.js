const DIETS = new Set(['veg', 'jain', 'eggetarian', 'nonveg']);
const DISH_TYPES = new Set(['veg', 'egg', 'nonveg']);
const ALLERGENS = new Set([
  'dairy',
  'egg',
  'gluten',
  'peanut',
  'shellfish',
  'soy',
  'tree_nut'
]);

const ALLERGEN_ALIASES = new Map([
  ['ground_nut', 'peanut'],
  ['ground_nuts', 'peanut'],
  ['groundnut', 'peanut'],
  ['groundnuts', 'peanut'],
  ['peanuts', 'peanut'],
  ['tree_nuts', 'tree_nut'],
  ['treenut', 'tree_nut'],
  ['treenuts', 'tree_nut']
]);

const DIET_ALIASES = new Map([
  ['vegetarian', 'veg'],
  ['eggitarian', 'eggetarian'],
  ['non_veg', 'nonveg'],
  ['non_vegetarian', 'nonveg']
]);

function normalizeLabel(value) {
  if (typeof value !== 'string') return null;

  return value.trim().toLowerCase().replace(/[\s-]+/g, '_');
}

export function normalizeDiet(value) {
  const label = normalizeLabel(value);
  const diet = DIET_ALIASES.get(label) || label;
  return DIETS.has(diet) ? diet : null;
}

export function normalizeAllergen(value) {
  const allergen = normalizeLabel(value);
  const canonical = ALLERGEN_ALIASES.get(allergen) || allergen;
  return ALLERGENS.has(canonical) ? canonical : null;
}

export function isDishAllowed(user, dish) {
  if (!user || !dish || !Array.isArray(user.allergens)) return false;

  const diet = normalizeDiet(user.diet);
  const dishType = normalizeLabel(dish.veg_type);
  if (!diet || !DISH_TYPES.has(dishType)) return false;
  if (typeof dish.jain_friendly !== 'boolean') return false;
  if (!Array.isArray(dish.allergens)) return false;

  const userAllergens = Array.from(user.allergens, normalizeAllergen);
  const dishAllergens = Array.from(dish.allergens, normalizeAllergen);
  if (
    userAllergens.some((allergen) => allergen === null) ||
    dishAllergens.some((allergen) => allergen === null)
  ) {
    return false;
  }

  if (userAllergens.some((allergen) => dishAllergens.includes(allergen))) {
    return false;
  }

  switch (diet) {
    case 'veg':
      return dishType === 'veg';
    case 'jain':
      return dishType === 'veg' && dish.jain_friendly;
    case 'eggetarian':
      return dishType === 'veg' || dishType === 'egg';
    case 'nonveg':
      return true;
    default:
      return false;
  }
}
