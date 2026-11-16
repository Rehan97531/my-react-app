const test = require('node:test');
const assert = require('node:assert/strict');
const { validateOrderRequest } = require('./order-validation');

const validOrder = {
  items: [{ productName: 'Apple', quantity: 2, country: 'Pakistan' }],
  customer: { name: 'Amina Khan', phone: '03001234567' },
  deliveryLocation: { address: 'House 10, Main Road', latitude: 31.5204, longitude: 74.3587 },
  paymentMethod: 'Cash on Delivery'
};

test('accepts a valid local delivery order and normalizes values', () => {
  const result = validateOrderRequest(validOrder);
  assert.equal(result.status, undefined);
  assert.equal(result.value.requestedItems[0].quantity, 2);
  assert.equal(result.value.customerName, 'Amina Khan');
});

test('rejects malformed contact, missing quantity, invalid location and long product name', () => {
  for (const changed of [
    { ...validOrder, customer: { ...validOrder.customer, phone: '123' } },
    { ...validOrder, items: [{ productName: 'Apple', quantity: 0 }] },
    { ...validOrder, deliveryLocation: { ...validOrder.deliveryLocation, latitude: 1 } },
    { ...validOrder, items: [{ productName: 'x'.repeat(121), quantity: 1 }] }
  ]) assert.equal(validateOrderRequest(changed).status, 400);
});

test('does not accept an online method as a completed payment', () => {
  assert.equal(validateOrderRequest({ ...validOrder, paymentMethod: 'Easypaisa' }).status, 503);
  assert.equal(validateOrderRequest({ ...validOrder, paymentMethod: 'unknown' }).status, 400);
});

test('rejects non-object item records', () => {
  assert.equal(validateOrderRequest({ ...validOrder, items: [null] }).status, 400);
  assert.equal(validateOrderRequest({ ...validOrder, items: [[]] }).status, 400);
});
