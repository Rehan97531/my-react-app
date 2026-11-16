const http = require('http');
const fs = require('fs/promises');
const path = require('path');
const { randomUUID } = require('crypto');

const PORT = Number(process.env.PORT) || 5000;
const dataDir = path.join(__dirname, 'data');
const productsPath = path.join(dataDir, 'products.json');
const ordersPath = path.join(dataDir, 'orders.json');
const products = require(productsPath);
let writeQueue = Promise.resolve();

function sendJson(response, status, body) {
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  });
  response.end(JSON.stringify(body));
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
        resolve(JSON.parse(body || '{}'));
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

async function saveOrder(order) {
  writeQueue = writeQueue.then(async () => {
    const savedOrders = JSON.parse(await fs.readFile(ordersPath, 'utf8'));
    savedOrders.push(order);
    await fs.writeFile(ordersPath, `${JSON.stringify(savedOrders, null, 2)}\n`);
  });
  return writeQueue;
}

const server = http.createServer(async (request, response) => {
  const url = new URL(request.url, `http://${request.headers.host || 'localhost'}`);
  const route = url.pathname;

  if (request.method === 'GET' && route === '/api/health') {
    return sendJson(response, 200, { status: 'ok', service: 'FreshMart API' });
  }

  if (request.method === 'GET' && route === '/api/products') {
    const search = (url.searchParams.get('search') || '').trim().toLowerCase();
    const category = (url.searchParams.get('category') || '').trim().toLowerCase();
    const results = products.filter(product =>
      (!search || product.name.toLowerCase().includes(search)) &&
      (!category || product.category === category)
    );
    return sendJson(response, 200, { products: results });
  }

  if (request.method === 'GET' && route.startsWith('/api/products/')) {
    const id = route.slice('/api/products/'.length);
    const product = products.find(item => slugify(item.name) === id);
    return product
      ? sendJson(response, 200, { product })
      : sendJson(response, 404, { error: 'Product not found.' });
  }

  if (request.method === 'POST' && route === '/api/orders') {
    try {
      const body = await readBody(request);
      const product = products.find(item => item.name.toLowerCase() === String(body.productName || '').trim().toLowerCase());
      const quantity = Number(body.quantity);
      if (!product) return sendJson(response, 400, { error: 'Choose a valid FreshMart product.' });
      if (!Number.isFinite(quantity) || quantity <= 0 || quantity > 100) {
        return sendJson(response, 400, { error: 'Quantity must be greater than 0 and no more than 100.' });
      }
      const order = {
        id: randomUUID(),
        productName: product.name,
        quantity,
        unit: product.unit,
        unitPrice: product.price,
        total: Math.round(product.price * quantity * 100) / 100,
        country: String(body.country || '').trim(),
        status: 'received',
        createdAt: new Date().toISOString()
      };
      await saveOrder(order);
      return sendJson(response, 201, { order });
    } catch (error) {
      return sendJson(response, error.status || 500, { error: error.status ? error.message : 'Could not save the order.' });
    }
  }

  return sendJson(response, 404, { error: 'API route not found.' });
});

server.listen(PORT, () => {
  console.log(`FreshMart API is running at http://localhost:${PORT}`);
});
