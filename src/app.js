import express from 'express';
import { createMcpExpressApp } from '@modelcontextprotocol/express';
import authRouter from './routes/auth.js';
import evalRouter from './routes/eval.js';
import mcpRouter from './routes/mcp.js';
import profileRouter from './routes/profile.js';
import restaurantsRouter from './routes/restaurants.js';

const app = express();

app.use(express.json());
app.get('/health', (_request, response) => {
  response.status(200).json({ status: 'ok' });
});

app.use('/auth', authRouter);
app.use('/api/eval', evalRouter);
app.use('/mcp', createMcpExpressApp({ host: '0.0.0.0' }), mcpRouter);
app.use('/profile', profileRouter);
app.use('/restaurants', restaurantsRouter);

export default app;
