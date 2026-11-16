# FreshMart React App

FreshMart is a React and Node.js grocery ordering app built with Vite and MongoDB.

## FreshMart backend

The Node.js API stores products and orders in MongoDB. Copy `.env.example` to `.env` if you want to change the database connection string. The default is `mongodb://127.0.0.1:27017/freshmart`. The API runs on port 5001.

From the project folder, run MongoDB, the backend, and React in separate terminals. To start the local MongoDB database:

```bash
mongod --dbpath server/data/mongodb --bind_ip 127.0.0.1 --port 27017
```

Keep that terminal open, then start the backend:

```bash
npm run server
```

```bash
npm start
```

The React development server proxies `/api` requests to the backend on port 5001. Local Vite origins on port 5173 are allowed during development. If you open the site through another local-network address, add that exact origin to `FRONTEND_ORIGINS` in `.env` (for example, `http://192.168.0.165:5173`) and restart the backend.

API routes:

- `GET /api/health` — backend status
- `GET /api/products?search=apple&category=fruit` — search/filter the catalog
- `GET /api/products/:product-slug` — get one product
- `GET /api/orders` — search/filter the latest 200 orders (admin session required)
- `POST /api/orders` — validate and save an order
- `GET /api/orders/:orderId` — public, limited order status lookup by UUID
- `POST /api/admin/login` — establish an HTTP-only admin session
- `GET /api/admin/session` and `POST /api/admin/logout` — check/end the admin session
- `GET /api/admin/dashboard` — database-backed order counts and today's sales (admin session required)
- `GET /api/admin/products` and `PATCH /api/admin/products/:slug/availability` — manage daily stock (admin session required)
- `PATCH /api/orders/:orderId/status` — update tracking status (admin session required)
- `POST /api/orders/:orderId/cancellation-request` — request cancellation using the order's customer phone

Customer pages are available at `/` and `/track-order`. Admin pages are `/admin` (login), `/admin/dashboard`, `/admin/products`, and `/admin/orders`. Direct navigation to protected admin URLs redirects unauthenticated visitors to `/admin`; the backend also checks the session on every admin data or mutation endpoint.

Checkout follows these three steps: (1) choose a product and quantity and start Place Order, (2) add the selected product to the cart and select Easypaisa, JazzCash, Bank Account, or Cash on Delivery, and (3) confirm a delivery location in Pakistan to submit the order. The quantity is required before step 1 can open, and a payment method is required before proceeding to step 3. The selected payment method is saved with the order; online payment processing still requires payment provider credentials/integration; Cash on Delivery is available without a gateway. The map is constrained to the Pakistan region and includes shortcuts for major Pakistani cities. Customers can click a delivery point or use their browser's current location. Browser location detection requires `localhost` or an HTTPS site; customers can still choose a point manually on the map. The selected coordinates and required address are saved with the order in MongoDB.

Send order JSON with `items: [{ productName, quantity, country }]` and `deliveryLocation: { latitude, longitude, address }`. The interactive map uses OpenStreetMap tiles and displays the required contributor attribution. Set `VITE_MAP_TILE_URL` in the frontend environment if you use a different tile provider.

FreshMart's delivery coverage area has not been configured. The order stores the selected pin, and the shop can confirm availability before dispatch. To check coverage automatically, configure the shop's service location and delivery boundary.

The product catalog is seeded from `server/data/products.json` at backend startup. Existing orders in `server/data/orders.json` are imported into MongoDB on startup.

## Security, performance, and deployment

### Admin setup

Copy `.env.example` to `.env` and replace `ADMIN_PASSWORD` with a unique password of at least 16 characters. Generate `ADMIN_SESSION_SECRET` with `node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"`. Keep `.env` private; it is excluded from Git. Open `/admin` to sign in. The admin dashboard reports counts and same-day sales from MongoDB; Products manages daily stock; Orders supports searching, filtering, status changes, and cancellation requests. Customers can request cancellation from `/track-order` while an order is still received by verifying the phone number used at checkout. Admin sessions use a signed, HTTP-only, SameSite cookie and expire after eight hours. In production, the cookie is Secure and the server refuses to start without a strong admin password, session secret, and remote MongoDB URI.

Order creation validates product names against MongoDB, recomputes prices on the server, and checks quantities, payment method, Pakistani phone numbers, addresses, and Pakistan map coordinates. API request sizes and lengths are bounded; order creation, sign-in, product queries, and tracking lookups have rate limits. Customer order listings are protected by admin authentication; tracking by order ID returns only the public order summary/status. The API sends security headers and checks browser origins.

### Performance check

Build the optimized frontend and measure local API latency with the backend running:

```bash
npm run build
npm run perf:api
```

The API check runs 80 read-only requests by default, reports p50/p95 latency and throughput, and fails on request errors or a product-list p95 above 1.5 seconds. It targets localhost by default. Do not point it at a public service without authorization and a safe test window.

### Container deployment

The Docker image builds the React frontend and serves it with the Node API from the same origin, so API requests and the admin cookie stay same-site. Use a managed MongoDB deployment and configure these environment variables in the container host's secret settings:

- `NODE_ENV=production`
- `MONGODB_URI` — private connection string for the hosted database
- `ADMIN_PASSWORD` — unique password of at least 16 characters
- `ADMIN_SESSION_SECRET` — random secret of at least 32 characters
- `PORT` — set by most container hosts; defaults to 5001

Build locally with `docker build -t freshmart .`. Run with secrets supplied by your deployment platform, expose its assigned port, and configure its health check to `GET /api/health`. The production Node server serves the built React application and `/track-order` and `/admin` routes. Use HTTPS at the host or reverse proxy. Do not commit `.env` or production secrets.

No public deployment has been performed from this workspace: that requires your hosting account and a production MongoDB connection string. Deploy the container image to your chosen host after adding the required secrets.

## Available Scripts

Run these commands from the project directory:

- `npm start` starts the Vite development server at `http://localhost:5173`.
- `npm run server` starts the API and connects to MongoDB at `MONGODB_URI`.
- `npm run test:server` runs server validation and admin-session tests.
- `npm run build` creates the production frontend in `build/`.
- `npm run preview` previews the production frontend locally.
- `npm run perf:api` measures local API latency (run the backend first).
