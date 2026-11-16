const http = require('http');
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const { randomUUID, randomBytes } = require('crypto');
const mongoose = require('mongoose');
const Product = require('./models/Product');
const Order = require('./models/Order');
const { validateOrderRequest } = require('./order-validation');
const { shopLocalDate, productAvailability, validateStockUpdate } = require('./product-availability');
const { createAdminToken, verifyAdminToken, passwordMatches } = require('./admin-session');

const projectDir = path.join(__dirname, '..');
const envPath = path.join(projectDir, '.env');
if (fs.existsSync(envPath)) process.loadEnvFile(envPath);

const PORT = Number(process.env.PORT) || 5001;
const production = process.env.NODE_ENV === 'production';
const dataDir = path.join(__dirname, 'data');
const productsPath = path.join(dataDir, 'products.json');
const ordersPath = path.join(dataDir, 'orders.json');
const buildDir = path.join(projectDir, 'build');
const productSeed = require(productsPath);
const MONGODB_URI = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/freshmart';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || '';
const configuredSessionSecret = process.env.ADMIN_SESSION_SECRET || '';
const ADMIN_SESSION_SECRET = configuredSessionSecret || randomBytes(32).toString('hex');
const extraAllowedOrigins = (process.env.FRONTEND_ORIGINS || '').split(',').map(origin => origin.trim()).filter(Boolean);
const rateBuckets = new Map();

function setSecurityHeaders(response) {
  response.setHeader('X-Content-Type-Options', 'nosniff');
  response.setHeader('X-Frame-Options', 'DENY');
  response.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  response.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(self)');
  response.setHeader('Content-Security-Policy', "default-src 'self'; base-uri 'self'; object-src 'none'; frame-ancestors 'none'; form-action 'self'; img-src 'self' data: blob: https://tile.openstreetmap.org; style-src 'self' 'unsafe-inline' https://cdnjs.cloudflare.com; font-src 'self' data: https://cdnjs.cloudflare.com; script-src 'self'; connect-src 'self'");
}

function sendJson(response, status, body) {
  setSecurityHeaders(response);
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  });
  response.end(JSON.stringify(body));
}

function clientAddress(request) {
  // Use the socket peer address. X-Forwarded-For is client-controlled unless
  // the app is explicitly configured behind a trusted proxy.
  return String(request.socket.remoteAddress || 'unknown').slice(0, 80);
}

function allowRequest(request, response, key, maximum, windowMs) {
  const now = Date.now();
  const bucketKey = `${clientAddress(request)}:${key}`;
  let bucket = rateBuckets.get(bucketKey);
  if (!bucket || bucket.expiresAt <= now) {
    bucket = { count: 0, expiresAt: now + windowMs };
    rateBuckets.set(bucketKey, bucket);
  }
  if (bucket.count >= maximum) {
    response.setHeader('Retry-After', String(Math.max(1, Math.ceil((bucket.expiresAt - now) / 1000))));
    sendJson(response, 429, { error: 'Too many requests. Wait a little and try again.' });
    return false;
  }
  bucket.count += 1;
  return true;
}

setInterval(() => {
  const now = Date.now();
  for (const [key, bucket] of rateBuckets) if (bucket.expiresAt <= now) rateBuckets.delete(key);
}, 5 * 60 * 1000).unref();

function applyCors(request, response) {
  const origin = request.headers.origin;
  if (!origin) return true;
  const forwardedProto = String(request.headers['x-forwarded-proto'] || '').split(',')[0].trim();
  const protocol = forwardedProto || (request.socket.encrypted ? 'https' : 'http');
  const requestOrigin = `${protocol}://${request.headers.host}`;
  const allowedOrigins = new Set(extraAllowedOrigins);
  if (!production) {
    allowedOrigins.add('http://localhost:3000');
    allowedOrigins.add('http://127.0.0.1:3000');
    allowedOrigins.add('http://localhost:5173');
    allowedOrigins.add('http://127.0.0.1:5173');
    allowedOrigins.add('http://localhost:5174');
    allowedOrigins.add('http://127.0.0.1:5174');
    try {
      const devOrigin = new URL(origin);
      const octets = devOrigin.hostname.split('.').map(Number);
      const isIpv4 = octets.length === 4 && octets.every(value => Number.isInteger(value) && value >= 0 && value <= 255);
      const [first, second] = octets;
      const isLocalNetwork = isIpv4 && (first === 10 || first === 127 || (first === 172 && second >= 16 && second <= 31) || (first === 192 && second === 168) || (first === 169 && second === 254));
      if (devOrigin.protocol === 'http:' && devOrigin.port === '5173' && isLocalNetwork) allowedOrigins.add(origin);
    } catch { /* Non-URL Origin values are rejected below. */ }
  }
 
  if (origin !== requestOrigin && !allowedOrigins.has(origin)) {
    sendJson(response, 403, { error: 'This website is not allowed to use the FreshMart API.' });
    return false;
  }
  response.setHeader('Access-Control-Allow-Origin', origin);
  response.setHeader('Access-Control-Allow-Credentials', 'true');
  response.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, OPTIONS');
  response.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  response.setHeader('Vary', 'Origin');
  return true;
}

function isAdminAuthenticated(request) {
  const cookieHeader = request.headers.cookie || '';
  const entry = cookieHeader.split(';').map(part => part.trim()).find(part => part.startsWith('freshmart_admin='));
  if (!entry) return false;
  const token = entry.slice('freshmart_admin='.length);
  return verifyAdminToken(ADMIN_SESSION_SECRET, token);
}

function issueAdminCookie(response) {
  const maxAge = 8 * 60 * 60;
  const token = createAdminToken(ADMIN_SESSION_SECRET, Date.now() + maxAge * 1000);
  response.setHeader('Set-Cookie', `freshmart_admin=${token}; HttpOnly; SameSite=Strict; Path=/api; Max-Age=${maxAge}${production ? '; Secure' : ''}`);
}

function clearAdminCookie(response) {
  response.setHeader('Set-Cookie', `freshmart_admin=; HttpOnly; SameSite=Strict; Path=/api; Max-Age=0${production ? '; Secure' : ''}`);
}

function safePasswordMatch(candidate) {
  return passwordMatches(candidate, ADMIN_PASSWORD);
}

const contentTypes = {
  '.css': 'text/css; charset=utf-8', '.html': 'text/html; charset=utf-8', '.ico': 'image/x-icon',
  '.js': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.svg': 'image/svg+xml',
  '.webp': 'image/webp', '.avif': 'image/avif', '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf'
};

async function serveFrontend(request, response, route) {
  if (!production || !['GET', 'HEAD'].includes(request.method) || route.startsWith('/api/')) return false;
  let decodedPath;
  try { decodedPath = decodeURIComponent(route); }
  catch { decodedPath = '/'; }
  const safeRoot = path.resolve(buildDir);
  const target = path.resolve(safeRoot, `.${decodedPath}`);
  if (target !== safeRoot && !target.startsWith(`${safeRoot}${path.sep}`)) {
    response.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    response.end('Not found');
    return true;
  }
  let filePath = target;
  try {
    const stats = await fsp.stat(filePath);
    if (!stats.isFile()) filePath = path.join(safeRoot, 'index.html');
  } catch {
    if (path.extname(decodedPath)) {
      response.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      response.end('Not found');
      return true;
    }
    filePath = path.join(safeRoot, 'index.html');
  }
  try {
    const stats = await fsp.stat(filePath);
    const isHashedAsset = filePath.includes(`${path.sep}static${path.sep}`) || filePath.includes(`${path.sep}assets${path.sep}`);
    setSecurityHeaders(response);
    response.writeHead(200, {
      'Content-Type': contentTypes[path.extname(filePath).toLowerCase()] || 'application/octet-stream',
      'Content-Length': stats.size,
      'Cache-Control': isHashedAsset ? 'public, max-age=31536000, immutable' : 'no-cache'
    });
    if (request.method === 'HEAD') response.end();
    else fs.createReadStream(filePath).pipe(response);
  } catch {
    response.writeHead(503, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
    response.end('Frontend build is missing. Run npm run build first.');
  }
  return true;
}

function readBody(request) {
  return new Promise((resolve, reject) => {
    let body = '';
    request.on('data', chunk => {
      body += chunk;
      if (body.length > 1024 * 1024) {
        reject(Object.assign(new Error('Request body is too large.'), { status: 413 }));
        request.destroy();
      }
    });
    request.on('end', () => {
      try {
        const parsed = JSON.parse(body || '{}');
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          reject(Object.assign(new Error('Request body must be a JSON object.'), { status: 400 }));
          return;
        }
        resolve(parsed);
      } catch {
        reject(Object.assign(new Error('Request body must be valid JSON.'), { status: 400 }));
      }
    });
    request.on('error', reject);
  });
}

function slugify(value) {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

async function seedProducts() {
  await Product.bulkWrite(productSeed.map(product => ({
    updateOne: {
      filter: { slug: slugify(product.name) },
      update: {
        $set: { ...product, slug: slugify(product.name) },
        $setOnInsert: { stock: 0, isAvailable: false, availabilityDate: '' }
      },
      upsert: true
    }
  })), { ordered: false });
}

async function importOldOrders() {
  if (!fs.existsSync(ordersPath)) return;
  try {
    const oldOrders = JSON.parse(await fsp.readFile(ordersPath, 'utf8'));
    for (const oldOrder of oldOrders) {
      if (!oldOrder.id || !oldOrder.productName) continue;
      const product = await Product.findOne({ name: oldOrder.productName });
      if (!product) continue;
      await Order.updateOne(
        { orderId: oldOrder.id },
        { $setOnInsert: {
          orderId: oldOrder.id,
          product: product._id,
          productName: product.name,
          quantity: Number(oldOrder.quantity),
          unit: oldOrder.unit || product.unit,
          unitPrice: Number(oldOrder.unitPrice ?? product.price),
          total: Number(oldOrder.total ?? product.price * oldOrder.quantity),
          country: oldOrder.country || '',
          status: oldOrder.status || 'received',
          createdAt: oldOrder.createdAt ? new Date(oldOrder.createdAt) : new Date()
        } },
        { upsert: true }
      );
    }
  } catch (error) {
    console.warn(`Could not import previous orders.json: ${error.message}`);
  }
}

async function handleRequest(request, response) {
  const url = new URL(request.url, `http://${request.headers.host || 'localhost'}`);
  const route = url.pathname;

  if (!applyCors(request, response)) return;
  if (request.method === 'OPTIONS') {
    response.writeHead(204, { 'Cache-Control': 'no-store' });
    response.end();
    return;
  }

  if (request.method === 'POST' && route === '/api/admin/login') {
    if (!allowRequest(request, response, 'admin-login', 5, 15 * 60 * 1000)) return;
    if (!ADMIN_PASSWORD) return sendJson(response, 503, { error: 'Admin login is not configured. Set ADMIN_PASSWORD in the server environment.' });
    const body = await readBody(request);
    const password = typeof body.password === 'string' && body.password.length <= 256 ? body.password : '';
    if (!password || !safePasswordMatch(password)) return sendJson(response, 401, { error: 'Incorrect admin password.' });
    issueAdminCookie(response);
    return sendJson(response, 200, { authenticated: true });
  }

  if (request.method === 'GET' && route === '/api/admin/products') {
    if (!isAdminAuthenticated(request)) return sendJson(response, 401, { error: 'Admin login is required to manage product stock.' });
    const today = shopLocalDate();
    const products = await Product.find().select('slug name category price unit stock isAvailable availabilityDate').sort({ category: 1, name: 1 }).lean();
    return sendJson(response, 200, { products: products.map(product => ({ ...product, ...productAvailability(product, today) })) });
  }

  if (request.method === 'GET' && route === '/api/admin/dashboard') {
    if (!isAdminAuthenticated(request)) return sendJson(response, 401, { error: 'Admin login is required to view the dashboard.' });
    const dayStart = new Date(`${shopLocalDate()}T00:00:00+05:00`);
    const dayEnd = new Date(dayStart.getTime() + 24 * 60 * 60 * 1000);
    const [totalOrders, receivedOrders, processingOrders, cancellationRequests, cancelledOrders, completedOrders, dailySales] = await Promise.all([
      Order.countDocuments(), Order.countDocuments({ status: 'received' }), Order.countDocuments({ status: 'processing' }),
      Order.countDocuments({ cancellationRequested: true }), Order.countDocuments({ status: 'cancelled' }),
      Order.countDocuments({ status: 'completed' }),
      Order.aggregate([{ $match: { createdAt: { $gte: dayStart, $lt: dayEnd }, status: { $ne: 'cancelled' } } }, { $group: { _id: null, total: { $sum: '$total' } } }])
    ]);
    return sendJson(response, 200, { stats: { totalOrders, pendingOrders: receivedOrders, processingOrders, cancellationRequests, cancelledOrders, completedOrders, dailySales: dailySales[0]?.total || 0 } });
  }

  if (request.method === 'PATCH' && route.startsWith('/api/admin/products/') && route.endsWith('/availability')) {
    if (!isAdminAuthenticated(request)) return sendJson(response, 401, { error: 'Admin login is required to manage product stock.' });
    if (!allowRequest(request, response, 'admin-product-stock', 120, 60 * 1000)) return;
    let slug;
    try { slug = decodeURIComponent(route.slice('/api/admin/products/'.length, -'/availability'.length)).trim(); }
    catch { return sendJson(response, 400, { error: 'Choose a valid product.' }); }
    if (!slug || slug.length > 120 || slug.includes('/')) return sendJson(response, 400, { error: 'Choose a valid product.' });
    const body = await readBody(request);
    const validation = validateStockUpdate(body);
    if (validation.status) return sendJson(response, validation.status, { error: validation.error });
    const updated = await Product.findOneAndUpdate({ slug }, { $set: validation.value }, { new: true, runValidators: true })
      .select('slug name category price unit stock isAvailable availabilityDate').lean();
    if (!updated) return sendJson(response, 404, { error: 'Product not found.' });
    return sendJson(response, 200, { product: { ...updated, ...productAvailability(updated) } });
  }

  if (request.method === 'GET' && route === '/api/admin/session') {
    return sendJson(response, 200, { authenticated: isAdminAuthenticated(request) });
  }

  if (request.method === 'POST' && route === '/api/admin/logout') {
    clearAdminCookie(response);
    return sendJson(response, 200, { authenticated: false });
  }

  if (request.method === 'GET' && route === '/') {
    return sendJson(response, 200, {
      service: 'FreshMart API',
      status: 'ok',
      database: mongoose.connection.readyState === 1 ? 'connected' : 'disconnected',
      routes: [
        'GET /api/health',
        'GET /api/products',
        'GET /api/products/:product-slug',
        'GET /api/orders',
        'GET /api/orders/:orderId',
        'POST /api/orders'
      ],
      frontend: 'Open the React app on port 3000.'
    });
  }

  if (request.method === 'GET' && route === '/api/health') {
    return sendJson(response, 200, {
      status: 'ok',
      service: 'FreshMart API',
      database: mongoose.connection.readyState === 1 ? 'connected' : 'disconnected'
    });
  }

  if (request.method === 'GET' && route === '/api/products') {
    if (!allowRequest(request, response, 'products', 180, 60 * 1000)) return;
    const search = (url.searchParams.get('search') || '').trim();
    const category = (url.searchParams.get('category') || '').trim().toLowerCase();
    const supportedCategories = new Set(['fruit', 'vegetable', 'grocery', 'tea', 'fruit-variety']);
    if (search.length > 100) return sendJson(response, 400, { error: 'Search text cannot exceed 100 characters.' });
    if (category && !supportedCategories.has(category)) return sendJson(response, 400, { error: 'Choose a valid product category.' });
    const filter = {};
    if (search) filter.name = { $regex: search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: 'i' };
    if (category) filter.category = category;
    const today = shopLocalDate();
    const results = await Product.find(filter).select('name category price unit stock isAvailable availabilityDate').sort({ category: 1, name: 1 }).lean();
    return sendJson(response, 200, { products: results.map(product => ({ ...product, ...productAvailability(product, today) })) });
  }

  if (request.method === 'GET' && route.startsWith('/api/products/')) {
    if (!allowRequest(request, response, 'product-detail', 180, 60 * 1000)) return;
    let slug;
    try { slug = decodeURIComponent(route.slice('/api/products/'.length)); }
    catch { return sendJson(response, 400, { error: 'Enter a valid product link.' }); }
    if (!slug || slug.length > 120 || slug.includes('/')) return sendJson(response, 400, { error: 'Enter a valid product link.' });
    const product = await Product.findOne({ slug }).select('name category price unit stock isAvailable availabilityDate').lean();
    const today = shopLocalDate();
    return product
      ? sendJson(response, 200, { product: { ...product, ...productAvailability(product, today) } })
      : sendJson(response, 404, { error: 'Product not found.' });
  }

  if (request.method === 'GET' && route === '/api/orders') {
    if (!isAdminAuthenticated(request)) return sendJson(response, 401, { error: 'Admin login is required to view orders.' });
    const search = (url.searchParams.get('search') || '').trim();
    const status = (url.searchParams.get('status') || '').trim();
    if (search.length > 100 || (status && !['received', 'processing', 'completed', 'cancelled'].includes(status))) return sendJson(response, 400, { error: 'Choose a valid order search or status.' });
    const filter = {};
    if (status) filter.status = status;
    if (url.searchParams.get('cancellationRequested') === 'true') filter.cancellationRequested = true;
    if (search) {
      const escaped = search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      filter.$or = ['orderId', 'productName', 'customerName', 'customerPhone'].map(field => ({ [field]: { $regex: escaped, $options: 'i' } }));
    }
    const orders = await Order.find(filter).sort({ createdAt: -1 }).limit(200).select('orderId productName quantity unit unitPrice total country customerName customerPhone paymentMethod deliveryLocation status cancellationRequested createdAt').lean();
    return sendJson(response, 200, { orders });
  }

  if (request.method === 'PATCH' && route.startsWith('/api/orders/') && route.endsWith('/status')) {
    if (!isAdminAuthenticated(request)) return sendJson(response, 401, { error: 'Admin login is required to update orders.' });
    if (!allowRequest(request, response, 'admin-order-update', 60, 60 * 1000)) return;
    let orderId;
    try { orderId = decodeURIComponent(route.slice('/api/orders/'.length, -'/status'.length)).trim(); }
    catch { return sendJson(response, 400, { error: 'Choose a valid order.' }); }
    const body = await readBody(request);
    const allowedStatuses = new Set(['received', 'processing', 'completed', 'cancelled']);
    if (!orderId || orderId.length > 100 || orderId.includes('/') || !allowedStatuses.has(body.status)) {
      return sendJson(response, 400, { error: 'Choose a valid order and status.' });
    }
    const updated = await Order.findOneAndUpdate({ orderId }, { $set: { status: body.status, cancellationRequested: false } }, { new: true, runValidators: true })
      .select('orderId status').lean();
    if (!updated) return sendJson(response, 404, { error: 'Order not found.' });
    return sendJson(response, 200, { order: { id: updated.orderId, status: updated.status } });
  }

  if (request.method === 'POST' && route.startsWith('/api/orders/') && route.endsWith('/cancellation-request')) {
    if (!allowRequest(request, response, 'order-cancellation-request', 10, 60 * 60 * 1000)) return;
    let orderId;
    try { orderId = decodeURIComponent(route.slice('/api/orders/'.length, -'/cancellation-request'.length)).trim(); }
    catch { return sendJson(response, 400, { error: 'Enter a valid order ID.' }); }
    if (!orderId || orderId.length > 100 || orderId.includes('/')) return sendJson(response, 400, { error: 'Enter a valid order ID.' });
    const body = await readBody(request);
    const phone = typeof body.phone === 'string' ? body.phone.trim().replace(/[\\s()-]/g, '') : '';
    if (phone.length < 7 || phone.length > 20) return sendJson(response, 400, { error: 'Enter the phone number used for this order.' });
    const order = await Order.findOne({ orderId });
    if (!order || order.customerPhone.replace(/[\\s()-]/g, '') !== phone) return sendJson(response, 404, { error: 'We could not verify this order and phone number.' });
    if (order.status !== 'received') return sendJson(response, 409, { error: 'Cancellation requests are only available before the order is processed.' });
    if (order.cancellationRequested) return sendJson(response, 200, { requested: true, message: 'A cancellation request is already waiting for review.' });
    order.cancellationRequested = true;
    await order.save();
    return sendJson(response, 200, { requested: true, message: 'Your cancellation request was sent to FreshMart.' });
  }

  if (request.method === 'GET' && route.startsWith('/api/orders/')) {
    if (!allowRequest(request, response, 'order-tracking', 60, 60 * 1000)) return;
    let orderId;
    try { orderId = decodeURIComponent(route.slice('/api/orders/'.length)).trim(); }
    catch { return sendJson(response, 400, { error: 'Enter a valid order ID.' }); }
    if (!orderId || orderId.length > 100 || orderId.includes('/')) return sendJson(response, 400, { error: 'Enter a valid order ID.' });
    const order = await Order.findOne({ orderId }).select('orderId productName quantity unit total status cancellationRequested createdAt').lean();
    if (!order) return sendJson(response, 404, { error: 'No order was found with that ID.' });
    return sendJson(response, 200, { order: {
      id: order.orderId, productName: order.productName, quantity: order.quantity,
      unit: order.unit, total: order.total, status: order.status, cancellationRequested: Boolean(order.cancellationRequested), createdAt: order.createdAt
    } });
  }

  if (request.method === 'POST' && route === '/api/orders') {
    if (!allowRequest(request, response, 'create-order', 12, 60 * 60 * 1000)) return;
    const body = await readBody(request);
    const validation = validateOrderRequest(body);
    if (validation.status) return sendJson(response, validation.status, { error: validation.error });
    const { requestedItems, paymentMethod, customerName, customerPhone, deliveryAddress, latitude, longitude } = validation.value;
    const today = shopLocalDate();
    const orderItems = [];
    const requestedStock = new Map();
    for (const item of requestedItems) {
      const { productName, quantity, country } = item;
      const product = await Product.findOne({ name: { $regex: `^${productName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, $options: 'i' } });
      if (!product) return sendJson(response, 400, { error: `Choose a valid FreshMart product: ${productName || 'unknown product'}.` });
      const availability = productAvailability(product, today);
      if (!availability.availableToday) {
        return sendJson(response, 409, { error: `${product.name} is unavailable today. Please remove it from your cart or try again after stock is confirmed.` });
      }
      const current = requestedStock.get(String(product._id)) || { product, quantity: 0 };
      current.quantity += quantity;
      if (current.quantity > availability.stock) {
        return sendJson(response, 409, { error: `Only ${availability.stock} ${product.unit} of ${product.name} are available today.` });
      }
      requestedStock.set(String(product._id), current);
      orderItems.push({ product, productName: product.name, quantity, country });
    }

    const orderDocuments = orderItems.map(({ product, productName, quantity, country }) => ({
      orderId: randomUUID(),
      product: product._id,
      productName,
      quantity,
      unit: product.unit,
      unitPrice: product.price,
      total: Math.round(product.price * quantity * 100) / 100,
      country,
      customerName,
      customerPhone,
      paymentMethod,
      deliveryLocation: {
        latitude,
        longitude,
        address: deliveryAddress.slice(0, 300)
      },
      status: 'received'
    }));
    const reservations = [];
    let orders;
    try {
      const stockRequests = [...requestedStock.values()].sort((left, right) => String(left.product._id).localeCompare(String(right.product._id)));
      for (const { product, quantity } of stockRequests) {
        const reserved = await Product.findOneAndUpdate(
          { _id: product._id, isAvailable: true, availabilityDate: today, stock: { $gte: quantity } },
          { $inc: { stock: -quantity } },
          { new: true }
        );
        if (!reserved) throw Object.assign(new Error(`${product.name} stock changed while you were checking out. Please refresh your cart and try again.`), { status: 409 });
        reservations.push({ productId: product._id, quantity });
        if (reserved.stock === 0) {
          await Product.updateOne({ _id: product._id, availabilityDate: today, stock: 0 }, { $set: { isAvailable: false } });
        }
      }
      orders = await Order.insertMany(orderDocuments, { ordered: true });
    } catch (error) {
      await Order.deleteMany({ orderId: { $in: orderDocuments.map(order => order.orderId) } });
      for (const reservation of reservations) {
        await Product.updateOne(
          { _id: reservation.productId, availabilityDate: today },
          { $inc: { stock: reservation.quantity }, $set: { isAvailable: true } }
        );
      }
      if (error.status === 409) return sendJson(response, 409, { error: error.message });
      throw error;
    }

    const serializedOrders = orders.map(order => ({
      id: order.orderId,
      productName: order.productName,
      quantity: order.quantity,
      unit: order.unit,
      unitPrice: order.unitPrice,
      total: order.total,
      country: order.country,
      paymentMethod: order.paymentMethod,
      deliveryLocation: order.deliveryLocation,
      status: order.status,
      createdAt: order.createdAt
    }));
    return sendJson(response, 201, {
      orders: serializedOrders,
      order: serializedOrders[0]
    });
  }

  if (await serveFrontend(request, response, route)) return;
  return sendJson(response, 404, { error: 'API route not found.' });
}

const server = http.createServer((request, response) => {
  handleRequest(request, response).catch(error => {
    console.error('FreshMart API error:', error);
    if (!response.headersSent) {
      sendJson(response, error.status || 500, {
        error: error.status ? error.message : 'FreshMart could not complete the request.'
      });
    }
  });
});

async function startServer() {
  try {
    if (production && ADMIN_PASSWORD.length < 16) throw new Error('Set ADMIN_PASSWORD to a strong password of at least 16 characters before production deployment.');
    if (production && configuredSessionSecret.length < 32) throw new Error('Set ADMIN_SESSION_SECRET to a random secret of at least 32 characters before production deployment.');
    if (production && (!process.env.MONGODB_URI || /127\.0\.0\.1|localhost/i.test(MONGODB_URI))) throw new Error('Set MONGODB_URI to a private hosted MongoDB database before production deployment.');
    await mongoose.connect(MONGODB_URI, { serverSelectionTimeoutMS: 5000 });
    await seedProducts();
    await importOldOrders();
    server.requestTimeout = 30_000;
    server.headersTimeout = 15_000;
    server.keepAliveTimeout = 5_000;
    server.on('error', error => {
      if (error.code === 'EADDRINUSE') console.error(`Port ${PORT} is already in use. Stop the existing FreshMart server or set a different PORT.`);
      else console.error('FreshMart server failed:', error.message);
      process.exitCode = 1;
      mongoose.disconnect().finally(() => process.exit(1));
    });
    server.listen(PORT, () => {
      console.log(`FreshMart API is running at http://localhost:${PORT}`);
      console.log(`MongoDB is connected to ${mongoose.connection.name}.`);
    });
  } catch (error) {
    console.error('Could not connect to MongoDB. Start MongoDB or set MONGODB_URI in .env.');
    console.error(error.message);
    process.exit(1);
  }
}

startServer();
