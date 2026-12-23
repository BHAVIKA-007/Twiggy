import assert from 'node:assert/strict';
import express from 'express';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import request from 'supertest';
import { createApp } from '../src/app.js';

test('production web assets and browser fallback leave API paths untouched', async (t) => {
  const webDistPath = mkdtempSync(path.join(os.tmpdir(), 'twiggy-web-'));
  mkdirSync(path.join(webDistPath, 'assets'));
  writeFileSync(
    path.join(webDistPath, 'index.html'),
    '<!doctype html><html><body><div id="app">Twiggy web</div></body></html>'
  );
  writeFileSync(path.join(webDistPath, 'assets', 'main.js'), 'window.ready = true;');
  t.after(() => rmSync(webDistPath, { recursive: true, force: true }));

  const chatRouter = express.Router();
  chatRouter.post('/', (_request, response) =>
    response.status(418).json({ route: 'chat' })
  );
  const cartRouter = express.Router();
  cartRouter.get('/', (_request, response) =>
    response.status(418).json({ route: 'cart' })
  );
  const app = createApp({ webDistPath, chatRouter, cartRouter });

  const home = await request(app).get('/').set('Accept', 'text/html');
  assert.equal(home.status, 200);
  assert.match(home.text, /Twiggy web/);

  const browserRoute = await request(app).get('/chat').set('Accept', 'text/html');
  assert.equal(browserRoute.status, 200);
  assert.match(browserRoute.text, /Twiggy web/);

  const asset = await request(app).get('/assets/main.js');
  assert.equal(asset.status, 200);
  assert.match(asset.text, /window.ready/);

  const health = await request(app).get('/health').set('Accept', 'text/html');
  assert.equal(health.status, 200);
  assert.deepEqual(health.body, { status: 'ok' });

  const chat = await request(app).post('/api/chat').send({});
  assert.equal(chat.status, 418);
  assert.deepEqual(chat.body, { route: 'chat' });

  const cart = await request(app).get('/api/cart');
  assert.equal(cart.status, 418);
  assert.deepEqual(cart.body, { route: 'cart' });

  const profile = await request(app).get('/profile').set('Accept', 'text/html');
  assert.equal(profile.status, 401);
  assert.doesNotMatch(profile.text, /Twiggy web/);

  for (const apiPath of [
    '/mcp',
    '/auth/unknown',
    '/api/unknown',
    '/restaurants'
  ]) {
    const response = await request(app).get(apiPath).set('Accept', 'text/html');
    assert.doesNotMatch(response.text, /Twiggy web/, apiPath);
  }

  assert.equal((await request(app).get('/auth/unknown')).status, 404);
  assert.equal((await request(app).get('/api/unknown')).status, 404);
  assert.equal((await request(app).get('/restaurants')).status, 400);
});
