import assert from 'node:assert/strict';
import test from 'node:test';
import request from 'supertest';
import app from '../src/app.js';

test('GET /health returns HTTP 200 and an ok status', async () => {
  const response = await request(app).get('/health');

  assert.equal(response.status, 200);
  assert.deepEqual(response.body, { status: 'ok' });
});

test('POST /mcp requires bearer authentication', async () => {
  const response = await request(app).post('/mcp').send({});

  assert.equal(response.status, 401);
  assert.deepEqual(response.body, { error: 'Authentication required' });
});
