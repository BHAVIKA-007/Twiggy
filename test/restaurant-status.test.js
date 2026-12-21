import assert from 'node:assert/strict';
import test from 'node:test';
import { getRestaurantStatus } from '../src/services/restaurant-status.js';

function clockAt(instant) {
  return () => new Date(instant);
}

test('10:00-23:00 is open at its start and closed at its end in Asia/Kolkata', () => {
  const restaurant = { id: 'R001', is_open: true, open_hours: '10:00-23:00' };

  assert.equal(
    getRestaurantStatus(restaurant, clockAt('2026-12-21T04:30:00.000Z')),
    'open'
  );
  assert.equal(
    getRestaurantStatus(restaurant, clockAt('2026-12-21T17:30:00.000Z')),
    'closed'
  );
});

test('18:00-02:00 supports midnight and excludes its closing boundary', () => {
  const restaurant = { id: 'R010', is_open: true, open_hours: '18:00-02:00' };

  assert.equal(
    getRestaurantStatus(restaurant, clockAt('2026-12-21T12:30:00.000Z')),
    'open'
  );
  assert.equal(
    getRestaurantStatus(restaurant, clockAt('2026-12-21T20:29:00.000Z')),
    'open'
  );
  assert.equal(
    getRestaurantStatus(restaurant, clockAt('2026-12-21T20:30:00.000Z')),
    'closed'
  );
});

test('is_open false overrides otherwise-open hours', () => {
  const restaurant = { id: 'R013', is_open: false, open_hours: '10:00-23:00' };

  assert.equal(
    getRestaurantStatus(restaurant, clockAt('2026-12-21T06:30:00.000Z')),
    'closed'
  );
});
