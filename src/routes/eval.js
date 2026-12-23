import { Router } from 'express';
import Restaurant from '../models/restaurant.js';
import User from '../models/user.js';
import { issueToken } from '../services/auth.js';
import {
  profileValidationDetails,
  validateEvalProfile
} from '../services/profile-validation.js';

export function createEvalRouter({
  UserModel = User,
  RestaurantModel = Restaurant,
  clock = () => new Date()
} = {}) {
  const router = Router();

  router.post('/token', async (request, response, next) => {
    try {
      const cities = await RestaurantModel.distinct('city');
      const profile = validateEvalProfile(request.body, cities);
      if (!profile.success) {
        return response.status(400).json({
          error: 'Invalid profile',
          details: profileValidationDetails(profile.error)
        });
      }

      const user = await UserModel.create({
        ...profile.data,
        address: `Default delivery address, ${profile.data.city}`
      });
      const token = await issueToken(user._id, { UserModel, clock });
      return response.status(200).json({ token });
    } catch (error) {
      return next(error);
    }
  });

  return router;
}

export default createEvalRouter();
