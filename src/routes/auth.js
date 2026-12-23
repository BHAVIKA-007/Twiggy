import { Router } from 'express';
import bcrypt from 'bcrypt';
import { z } from 'zod';
import Restaurant from '../models/restaurant.js';
import User from '../models/user.js';
import { issueToken } from '../services/auth.js';
import {
  profileValidationDetails,
  validateProfile
} from '../services/profile-validation.js';

const PASSWORD_HASH_ROUNDS = 10;
const passwordSchema = z
  .string()
  .min(1)
  .refine((password) => Buffer.byteLength(password, 'utf8') <= 72, {
    message: 'Password must be at most 72 bytes'
  });
const emailSchema = z
  .string()
  .trim()
  .email()
  .transform((email) => email.toLowerCase());
const credentialsSchema = z.object({
  email: emailSchema,
  password: passwordSchema
});
const signupSchema = z
  .object({
    email: emailSchema,
    password: passwordSchema,
    address: z.string(),
    diet: z.string(),
    allergens: z.array(z.string()),
    city: z.string(),
    budget: z.number()
  })
  .strict();
const loginSchema = credentialsSchema.strict();

function executeQuery(query) {
  return query && typeof query.lean === 'function' ? query.lean() : query;
}

async function findByEmail(UserModel, email) {
  let query = UserModel.findOne({ email });
  if (query && typeof query.select === 'function') {
    query = query.select('+passwordHash');
  }
  return executeQuery(query);
}

function validationResponse(response, label, error) {
  return response.status(400).json({
    error: `Invalid ${label}`,
    details: error.issues.map((issue) => ({
      path: issue.path.join('.'),
      message: issue.message
    }))
  });
}

function isDuplicateEmailError(error) {
  return error && error.code === 11000 && error.keyPattern?.email === 1;
}

export function createAuthRouter({
  UserModel = User,
  RestaurantModel = Restaurant,
  clock = () => new Date(),
  hashPassword = (password) => bcrypt.hash(password, PASSWORD_HASH_ROUNDS),
  verifyPassword = (password, passwordHash) =>
    bcrypt.compare(password, passwordHash)
} = {}) {
  const router = Router();

  router.post('/signup', async (request, response, next) => {
    const credentials = signupSchema.safeParse(request.body);
    if (!credentials.success) {
      return validationResponse(response, 'signup data', credentials.error);
    }

    try {
      const cities = await RestaurantModel.distinct('city');
      const { email, password, ...profileInput } = request.body;
      const profile = validateProfile(profileInput, cities);
      if (!profile.success) {
        return response.status(400).json({
          error: 'Invalid profile',
          details: profileValidationDetails(profile.error)
        });
      }

      if (await findByEmail(UserModel, credentials.data.email)) {
        return response.status(409).json({ error: 'Email already registered' });
      }

      const passwordHash = await hashPassword(credentials.data.password);
      const user = await UserModel.create({
        email: credentials.data.email,
        passwordHash,
        ...profile.data
      });
      const token = await issueToken(user._id, { UserModel, clock });
      return response.status(201).json({ token });
    } catch (error) {
      if (isDuplicateEmailError(error)) {
        return response.status(409).json({ error: 'Email already registered' });
      }
      return next(error);
    }
  });

  router.post('/login', async (request, response, next) => {
    const credentials = loginSchema.safeParse(request.body);
    if (!credentials.success) {
      return validationResponse(response, 'login data', credentials.error);
    }

    try {
      const user = await findByEmail(UserModel, credentials.data.email);
      if (
        !user ||
        typeof user.passwordHash !== 'string' ||
        !(await verifyPassword(credentials.data.password, user.passwordHash))
      ) {
        return response.status(401).json({ error: 'Invalid email or password' });
      }

      const token = await issueToken(user._id, { UserModel, clock });
      return response.status(200).json({ token });
    } catch (error) {
      return next(error);
    }
  });

  return router;
}

export default createAuthRouter();
