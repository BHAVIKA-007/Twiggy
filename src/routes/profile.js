import { Router } from 'express';
import Restaurant from '../models/restaurant.js';
import User from '../models/user.js';
import { createAuthMiddleware } from '../services/auth.js';
import {
  profileValidationDetails,
  validateProfile
} from '../services/profile-validation.js';

function executeQuery(query) {
  return query && typeof query.lean === 'function' ? query.lean() : query;
}

function profileResponse(user) {
  return {
    address: user.address,
    diet: user.diet,
    allergens: user.allergens,
    city: user.city,
    budget: user.budget
  };
}

export function createProfileRouter({
  UserModel = User,
  RestaurantModel = Restaurant,
  clock = () => new Date(),
  authMiddleware = createAuthMiddleware({ UserModel, clock })
} = {}) {
  const router = Router();
  router.use(authMiddleware);

  router.get('/', (request, response) => {
    return response.status(200).json(profileResponse(request.authenticatedUser));
  });

  router.put('/', async (request, response, next) => {
    try {
      const cities = await RestaurantModel.distinct('city');
      const profile = validateProfile(request.body, cities);
      if (!profile.success) {
        return response.status(400).json({
          error: 'Invalid profile',
          details: profileValidationDetails(profile.error)
        });
      }

      const user = await executeQuery(
        UserModel.findByIdAndUpdate(
          request.authenticatedUser._id,
          { $set: profile.data },
          { returnDocument: 'after', runValidators: true }
        )
      );
      if (!user) return response.status(404).json({ error: 'User not found' });

      return response.status(200).json(profileResponse(user));
    } catch (error) {
      return next(error);
    }
  });

  return router;
}

export default createProfileRouter();
