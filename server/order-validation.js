const PAYMENT_METHODS = new Set(['Easypaisa', 'JazzCash', 'Bank Account', 'Cash on Delivery']);

function validateOrderRequest(body) {
  const requestedItems = Array.isArray(body.items)
    ? body.items
    : [{ productName: body.productName, quantity: body.quantity, country: body.country }];
  const paymentMethod = typeof body.paymentMethod === 'string' ? body.paymentMethod : '';
  const customerName = typeof body.customer?.name === 'string' ? body.customer.name.trim() : '';
  const customerPhone = typeof body.customer?.phone === 'string' ? body.customer.phone.replace(/[\s()-]/g, '') : '';
  const deliveryAddress = typeof body.deliveryLocation?.address === 'string' ? body.deliveryLocation.address.trim() : '';
  const latitude = body.deliveryLocation?.latitude;
  const longitude = body.deliveryLocation?.longitude;

  if (customerName.length < 2 || customerName.length > 100) return { status: 400, error: 'Enter a name between 2 and 100 characters.' };
  if (!/^(?:\+92|0092|0)?3\d{9}$/.test(customerPhone)) return { status: 400, error: 'Enter a valid Pakistani mobile number, such as 03XXXXXXXXX.' };
  if (deliveryAddress.length < 5 || deliveryAddress.length > 300) return { status: 400, error: 'Enter a delivery address or nearby landmark (5 to 300 characters).' };
  if (!requestedItems.length || requestedItems.length > 50) return { status: 400, error: 'Your cart must contain between 1 and 50 products.' };
  if (requestedItems.some(item => !item || typeof item !== 'object' || Array.isArray(item))) return { status: 400, error: 'Each cart item must include a product and quantity.' };
  if (!PAYMENT_METHODS.has(paymentMethod)) return { status: 400, error: 'Select a valid payment method.' };
  if (paymentMethod !== 'Cash on Delivery') return { status: 503, error: 'Online payment is not configured. Select Cash on Delivery or configure the merchant gateway.' };
  if (typeof latitude !== 'number' || !Number.isFinite(latitude) || latitude < 23.5 || latitude > 37.1 || typeof longitude !== 'number' || !Number.isFinite(longitude) || longitude < 60.8 || longitude > 77.9) {
    return { status: 400, error: 'Select a valid delivery location on the map.' };
  }

  const normalizedItems = [];
  for (const item of requestedItems) {
    const productName = typeof item.productName === 'string' ? item.productName.trim() : '';
    const quantity = Number(item.quantity);
    const country = typeof item.country === 'string' ? item.country.trim() : typeof body.country === 'string' ? body.country.trim() : '';
    if (!productName || productName.length > 120) return { status: 400, error: 'Choose a valid product name (up to 120 characters).' };
    if (!Number.isFinite(quantity) || quantity <= 0 || quantity > 100) return { status: 400, error: `Quantity for ${productName} must be greater than 0 and no more than 100.` };
    if (country.length > 80) return { status: 400, error: 'Country text cannot exceed 80 characters.' };
    normalizedItems.push({ productName, quantity, country });
  }

  return { value: { requestedItems: normalizedItems, paymentMethod, customerName, customerPhone, deliveryAddress, latitude, longitude } };
}

module.exports = { validateOrderRequest };
