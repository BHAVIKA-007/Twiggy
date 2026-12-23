import { Router } from 'express';
import User from '../models/user.js';
import { createAuthMiddleware } from '../services/auth.js';
import { viewCart } from '../services/cart.js';

export function createCartRouter({
  UserModel = User,
  clock = () => new Date(),
  authMiddleware = createAuthMiddleware({ UserModel, clock }),
  viewCartService = viewCart
} = {}) {
  const router = Router();

  router.get('/', authMiddleware, async (request, response, next) => {
    try {
      const cart = await viewCartService(
        String(request.authenticatedUser._id)
      );
      return response.status(200).json({
        restaurant: cart.restaurant
          ? {
              id: cart.restaurant.id,
              name: cart.restaurant.name,
              status: cart.restaurant.status
            }
          : null,
        items: cart.items.map((item) => ({
          dishId: item.dishId,
          name: item.name,
          quantity: item.quantity,
          unitPrice: item.unitPrice,
          lineTotal: item.lineTotal
        })),
        excludeAllergens: cart.excludeAllergens,
        maxTotal: cart.maxTotal,
        conflicts: cart.conflicts.map((conflict) => ({
          dishId: conflict.dishId,
          name: conflict.name,
          quantity: conflict.quantity,
          allergens: conflict.allergens
        })),
        subtotal: cart.subtotal,
        total: cart.total
      });
    } catch (error) {
      return next(error);
    }
  });

  return router;
}

export default createCartRouter();
