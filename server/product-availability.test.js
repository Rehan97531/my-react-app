const test = require('node:test');
const assert = require('node:assert/strict');
const { shopLocalDate, productAvailability, validateStockUpdate } = require('./product-availability');

test('uses the shop local date in Pakistan', () => {
  assert.equal(shopLocalDate(new Date('2026-01-01T20:30:00.000Z')), '2026-01-02');
});

test('a product is available only when enabled, in stock, and confirmed today', () => {
  const today = '2026-01-02';
  assert.equal(productAvailability({ stock: 3, isAvailable: true, availabilityDate: today }, today).availableToday, true);
  assert.equal(productAvailability({ stock: 0, isAvailable: true, availabilityDate: today }, today).availableToday, false);
  assert.equal(productAvailability({ stock: 3, isAvailable: false, availabilityDate: today }, today).availableToday, false);
  assert.equal(productAvailability({ stock: 3, isAvailable: true, availabilityDate: '2026-01-01' }, today).availableToday, false);
  assert.equal(productAvailability({}, today).availableToday, false);
});

test('stock updates reactivate stocked items by default and respect manual unavailability', () => {
  assert.deepEqual(validateStockUpdate({ stock: 2 }, '2026-01-02').value, {
    stock: 2, isAvailable: true, availabilityDate: '2026-01-02'
  });
  assert.deepEqual(validateStockUpdate({ stock: 2, isAvailable: false }, '2026-01-02').value, {
    stock: 2, isAvailable: false, availabilityDate: '2026-01-02'
  });
  assert.equal(validateStockUpdate({ stock: 0 }, '2026-01-02').value.isAvailable, false);
});

test('rejects invalid stock and availability updates', () => {
  for (const body of [{ stock: -1 }, { stock: '3' }, { stock: Infinity }, { stock: 1000001 }, { stock: 1, isAvailable: 'yes' }]) {
    assert.equal(validateStockUpdate(body, '2026-01-02').status, 400);
  }
});
