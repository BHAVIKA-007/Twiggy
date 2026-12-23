import { Router } from 'express';
import { NodeStreamableHTTPServerTransport } from '@modelcontextprotocol/node';
import User from '../models/user.js';
import { createAuthMiddleware } from '../services/auth.js';
import { createTwiggyMcpServer } from '../mcp/server.js';
import { chatOrderApprovalStore } from '../services/chat-order-approval.js';

export function createMcpRouter({
  UserModel = User,
  clock = () => new Date(),
  createServer = createTwiggyMcpServer,
  serverOptions = {},
  orderApprovalStore = chatOrderApprovalStore
} = {}) {
  const router = Router();
  const authenticate = createAuthMiddleware({ UserModel, clock });

  router.post('/', authenticate, async (request, response, next) => {
    let server;
    try {
      server = createServer({
        ...serverOptions,
        user: request.authenticatedUser,
        clock,
        orderApprovalStore
      });
      const transport = new NodeStreamableHTTPServerTransport({
        sessionIdGenerator: undefined
      });
      await server.connect(transport);
      await transport.handleRequest(request, response, request.body);
    } catch (error) {
      return next(error);
    } finally {
      if (server) await server.close();
    }
  });

  return router;
}

export default createMcpRouter();
