import express from 'express';
import { createMcpExpressApp } from '@modelcontextprotocol/express';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import authRouter from './routes/auth.js';
import defaultCartRouter from './routes/cart.js';
import defaultChatRouter from './routes/chat.js';
import evalRouter from './routes/eval.js';
import mcpRouter from './routes/mcp.js';
import profileRouter from './routes/profile.js';
import restaurantsRouter from './routes/restaurants.js';

const defaultWebDistPath = fileURLToPath(new URL('../web/dist', import.meta.url));
const apiPaths = ['/mcp', '/auth', '/profile', '/api', '/health', '/restaurants'];

function isApiPath(requestPath) {
  return apiPaths.some(
    (apiPath) => requestPath === apiPath || requestPath.startsWith(`${apiPath}/`)
  );
}

export function createApp({
  webDistPath = defaultWebDistPath,
  chatRouter = defaultChatRouter,
  cartRouter = defaultCartRouter
} = {}) {
  const app = express();
  const resolvedWebDistPath = path.resolve(webDistPath);
  const indexPath = path.join(resolvedWebDistPath, 'index.html');
  const serveWebFiles = express.static(resolvedWebDistPath);

  app.use(express.json());
  app.get('/health', (_request, response) => {
    response.status(200).json({ status: 'ok' });
  });

  app.use('/auth', authRouter);
  app.use('/api/eval', evalRouter);
  app.use('/api/cart', cartRouter);
  app.use('/api/chat', chatRouter);
  app.use('/mcp', createMcpExpressApp({ host: '0.0.0.0' }), mcpRouter);
  app.use('/profile', profileRouter);
  app.use('/restaurants', restaurantsRouter);

  app.use((request, response, next) => {
    if (isApiPath(request.path)) return next();
    return serveWebFiles(request, response, next);
  });
  app.get('*', (request, response, next) => {
    if (
      isApiPath(request.path) ||
      !request.accepts('html') ||
      !existsSync(indexPath)
    ) {
      return next();
    }
    return response.sendFile(indexPath);
  });

  return app;
}

export default createApp();
