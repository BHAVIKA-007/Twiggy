import { Router } from 'express';
import { NodeStreamableHTTPServerTransport } from '@modelcontextprotocol/node';
import User from '../models/user.js';
import { createAuthMiddleware } from '../services/auth.js';
import { createTwiggyMcpServer } from '../mcp/server.js';

export function createMcpRouter({
  UserModel = User,
  clock = () => new Date(),
  createServer = createTwiggyMcpServer,
  serverOptions = {}
} = {}) {
  const router = Router();
  const authenticate = createAuthMiddleware({ UserModel, clock });

  router.post('/', authenticate, async (request, response, next) => {
    const server = createServer({
      ...serverOptions,
      user: request.authenticatedUser,
      clock
    });
    const transport = new NodeStreamableHTTPServerTransport({
      sessionIdGenerator: undefined
    });

    try {
      await server.connect(transport);
      await transport.handleRequest(request, response, request.body);
    } catch (error) {
      return next(error);
    } finally {
      await server.close();
    }
  });

  return router;
}

export default createMcpRouter();
