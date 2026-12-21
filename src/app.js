import express from 'express';
import restaurantsRouter from './routes/restaurants.js';

const app = express();

app.get('/health', (_request, response) => {
  response.status(200).json({ status: 'ok' });
});

app.use('/restaurants', restaurantsRouter);

export default app;
