import { createHash, randomBytes } from 'node:crypto';
import User from '../models/user.js';

export const TOKEN_TTL_MS = 24 * 60 * 60 * 1000;

function executeQuery(query) {
  return query && typeof query.lean === 'function' ? query.lean() : query;
}

function publicUser(user) {
  if (!user) return null;

  return {
    _id: user._id,
    email: user.email,
    address: user.address,
    diet: user.diet,
    allergens: user.allergens,
    city: user.city,
    budget: user.budget
  };
}

export function hashToken(token) {
  return createHash('sha256').update(token).digest('hex');
}

export async function issueToken(
  userId,
  { UserModel = User, clock = () => new Date() } = {}
) {
  const token = randomBytes(32).toString('hex');
  const tokenExpiresAt = new Date(clock().getTime() + TOKEN_TTL_MS);
  const user = await executeQuery(
    UserModel.findByIdAndUpdate(
      userId,
      {
        $set: {
          tokenHash: hashToken(token),
          tokenExpiresAt
        }
      },
      { returnDocument: 'after' }
    )
  );

  if (!user) throw new Error('Unable to issue token for user');
  return token;
}

export async function authenticateToken(
  token,
  { UserModel = User, clock = () => new Date() } = {}
) {
  if (typeof token !== 'string' || token.length === 0) return null;

  const user = await executeQuery(
    UserModel.findOne({
      tokenHash: hashToken(token),
      tokenExpiresAt: { $gt: clock() }
    })
  );

  return publicUser(user);
}

export function createAuthMiddleware({
  UserModel = User,
  clock = () => new Date()
} = {}) {
  return async (request, response, next) => {
    const authorization = request.get('authorization');
    const match =
      typeof authorization === 'string' &&
      /^Bearer ([^\s]+)$/i.exec(authorization);

    if (!match) {
      return response.status(401).json({ error: 'Authentication required' });
    }

    try {
      const user = await authenticateToken(match[1], { UserModel, clock });
      if (!user) {
        return response.status(401).json({ error: 'Invalid or expired token' });
      }

      request.authenticatedUser = user;
      return next();
    } catch (error) {
      return next(error);
    }
  };
}
