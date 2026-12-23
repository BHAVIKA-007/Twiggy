import { z } from 'zod';
import { normalizeAllergen, normalizeDiet } from './policy.js';

export const DEFAULT_EVAL_BUDGET = 500;

function profileSchema(cities, { includeAddress, defaultBudget } = {}) {
  const fields = {};
  if (includeAddress) fields.address = z.string().trim().min(1);

  fields.diet = z
    .enum(['veg', 'jain', 'eggetarian', 'nonveg'])
    .refine((diet) => normalizeDiet(diet) !== null);
  fields.allergens = z
    .array(z.string())
    .transform((allergens) => allergens.map(normalizeAllergen))
    .refine((allergens) => allergens.every((allergen) => allergen !== null), {
      message: 'Contains an unknown allergen'
    })
    .transform((allergens) => [...new Set(allergens)].sort());
  fields.city = z
    .string()
    .trim()
    .min(1)
    .refine((city) => cities.includes(city), {
      message: 'City must exist in restaurant data'
    });

  const budgetSchema = z.number().finite().nonnegative();
  fields.budget =
    defaultBudget === undefined ? budgetSchema : budgetSchema.default(defaultBudget);

  return z.object(fields).strict();
}

export function validateProfile(value, cities) {
  return profileSchema(cities, { includeAddress: true }).safeParse(value);
}

export function validateEvalProfile(value, cities) {
  return profileSchema(cities, {
    includeAddress: false,
    defaultBudget: DEFAULT_EVAL_BUDGET
  }).safeParse(value);
}

export function profileValidationDetails(error) {
  return error.issues.map((issue) => ({
    path: issue.path.join('.'),
    message: issue.message
  }));
}
