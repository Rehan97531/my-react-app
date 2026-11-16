const SHOP_TIME_ZONE = 'Asia/Karachi';

function shopLocalDate(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: SHOP_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).formatToParts(now);
  const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

function productAvailability(product, today = shopLocalDate()) {
  const stock = Number.isFinite(Number(product.stock)) ? Number(product.stock) : 0;
  const availabilityDate = typeof product.availabilityDate === 'string' ? product.availabilityDate : '';
  const isAvailable = Boolean(product.isAvailable);
  return {
    stock,
    isAvailable,
    availabilityDate,
    availableToday: isAvailable && stock > 0 && availabilityDate === today
  };
}

function validateStockUpdate(body, today = shopLocalDate()) {
  if (typeof body.stock !== 'number' || !Number.isFinite(body.stock) || body.stock < 0 || body.stock > 1000000) {
    return { status: 400, error: 'Stock must be a number between 0 and 1,000,000.' };
  }
  if (body.isAvailable !== undefined && typeof body.isAvailable !== 'boolean') {
    return { status: 400, error: 'Availability must be true or false.' };
  }
  const stock = Math.round(body.stock * 1000) / 1000;
  return {
    value: {
      stock,
      isAvailable: stock > 0 && (body.isAvailable === undefined ? true : body.isAvailable),
      availabilityDate: today
    }
  };
}

module.exports = { shopLocalDate, productAvailability, validateStockUpdate };
