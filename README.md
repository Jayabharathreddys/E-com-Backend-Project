# JBE Commerce — Backend API

Express.js + MongoDB REST API powering the JBE Commerce e-commerce platform.

|                  |                                                            |
| ---------------- | ---------------------------------------------------------- |
| **Live API URL** | https://ecom-backend-3sh8.onrender.com                     |
| **Frontend URL** | https://e-com-frontend-project-eta.vercel.app              |
| **Repo**         | https://github.com/Jayabharathreddys/E-com-Backend-Project |
| **DB**           | MongoDB Atlas                                              |

---

## Tech Stack

| Layer            | Technology                                                  |
| ---------------- | ----------------------------------------------------------- |
| Runtime          | Node.js 18+                                                 |
| Framework        | Express.js                                                  |
| Database         | MongoDB Atlas (Mongoose ODM)                                |
| Authentication   | JWT (7-day expiry) — httpOnly cookie + Bearer token header  |
| Password hashing | **bcrypt** (12 rounds)                                      |
| Email            | SendGrid HTTP API (axios — SMTP port 465 blocked on Render) |
| Payments         | Razorpay (lazy init)                                        |
| Rate limiting    | express-rate-limit                                          |
| Security headers | helmet                                                      |
| XSS protection   | xss (global middleware on all request bodies)               |
| CORS             | Credentials-enabled, specific origin only                   |
| Testing          | Jest + Supertest                                            |
| Deployment       | Render (Web Service)                                        |

---

## Quick Start

### 1. Install dependencies

```bash
npm install
```

### 2. Create `.env` (copy from `.env.example`)

```env
PORT=3001
DB_USER=your_mongo_user
DB_PASSWORD=your_mongo_password
DB_CLUSTER=yourcluster.mongodb.net
JWT_SECRET=your_jwt_signing_secret_min_32_chars
SECRET_KEY=your_aes_key_legacy
SENDGRID_API_KEY=SG.xxxxxxxxxxxxxxxxxxxx
SENDER_EMAIL=your-verified-sender@example.com
RAZORPAY_KEY_ID=rzp_test_xxx
RAZORPAY_KEY_SECRET=your_razorpay_secret
ALLOWED_ORIGIN=http://localhost:5173
```

### 3. Run the server

```bash
npm run dev      # development (nodemon, auto-reload)
npm start        # production
```

### 4. Seed the database

```bash
npm run seed
```

### 5. Run tests

```bash
npm test
```

---

## Environment Variables

| Variable              | Required | Description                                                                    |
| --------------------- | :------: | ------------------------------------------------------------------------------ |
| `PORT`                |    No    | Server port (default 3001)                                                     |
| `DB_USER`             |   Yes    | MongoDB Atlas username                                                         |
| `DB_PASSWORD`         |   Yes    | MongoDB Atlas password                                                         |
| `DB_CLUSTER`          |   Yes    | Cluster hostname e.g. `atlascluster.iw56sdc.mongodb.net`                       |
| `JWT_SECRET`          |   Yes    | **Dedicated** JWT signing secret (separate from AES key)                       |
| `SECRET_KEY`          |  Legacy  | AES key — kept for backward-compat; will be removed once all users re-register |
| `SENDGRID_API_KEY`    |   Yes    | SendGrid API key (starts with `SG.`)                                           |
| `SENDER_EMAIL`        |   Yes    | Verified sender email in SendGrid                                              |
| `RAZORPAY_KEY_ID`     |   Yes    | Razorpay public key (`rzp_test_` or `rzp_live_`)                               |
| `RAZORPAY_KEY_SECRET` |   Yes    | Razorpay secret key (used for HMAC verify)                                     |
| `ALLOWED_ORIGIN`      |   Yes    | Frontend URL for CORS — **no trailing slash**                                  |

> `ALLOWED_ORIGIN` must exactly match the browser origin (e.g. `https://e-com-frontend-project-eta.vercel.app`).

---

## API Endpoints

### Auth — `/api/auth`

| Method | Route                    | Auth | Rate Limited | Description                                            |
| ------ | ------------------------ | :--: | :----------: | ------------------------------------------------------ |
| POST   | `/signup`                |  No  |      No      | Register — bcrypt-hashes password (12 rounds)          |
| POST   | `/login`                 |  No  |     Yes      | Authenticate — sets cookie + returns token (7d expiry) |
| PATCH  | `/forgetpassword`        |  No  |     Yes      | Send OTP to email (OTP no longer in response)          |
| PATCH  | `/resetPassword/:userId` |  No  |      No      | Reset password with OTP                                |
| GET    | `/logout`                |  No  |      No      | Clear JWT cookie                                       |
| POST   | `/logout`                |  No  |      No      | Clear JWT cookie (used by frontend Navbar)             |

### Products — `/api/product`

| Method | Route         |     Auth     | Description                                                   |
| ------ | ------------- | :----------: | ------------------------------------------------------------- |
| GET    | `/`           |      No      | All products (supports `?sort=field asc\|desc&select=fields`) |
| GET    | `/categories` |      No      | Category list                                                 |
| GET    | `/:productId` |      No      | Single product                                                |
| POST   | `/`           | Admin/Seller | Create product                                                |
| PATCH  | `/:productId` | Admin/Seller | Update product                                                |
| DELETE | `/:productId` | Admin/Seller | Delete product                                                |

### Bookings — `/api/booking`

| Method | Route         | Auth  | Description                                                     |
| ------ | ------------- | :---: | --------------------------------------------------------------- |
| POST   | `/verify`     |  Yes  | Verify Razorpay payment — accepts `bookingId` OR `bookingIds[]` |
| POST   | `/:productId` |  Yes  | Initiate Razorpay order; creates pending booking                |
| GET    | `/`           | Admin | All bookings — **admin only**                                   |

> `/verify` must be declared before `/:productId` in the router to avoid route conflict.

### Reviews — `/api/review`

| Method | Route         | Auth | Description                                |
| ------ | ------------- | :--: | ------------------------------------------ |
| POST   | `/:productId` | Yes  | Add review (rating 1–5 required)           |
| GET    | `/:productId` |  No  | Get paginated reviews — `?page=1&limit=10` |

### Users — `/api/user`

| Method | Route      | Auth  | Description |
| ------ | ---------- | :---: | ----------- |
| GET    | `/`        | Admin | All users   |
| GET    | `/:userId` |  Yes  | Single user |
| POST   | `/`        | Admin | Create user |
| DELETE | `/:userId` | Admin | Delete user |

---

## Authentication Flow

```
1. POST /api/auth/login  { email, password }
2. Server runs bcrypt.compare(password, user.password)
3. Signs JWT with JWT_SECRET, expiresIn: 7d
4. Sets httpOnly cookie (sameSite=none, secure=true for cross-origin)
5. Returns token in response body: { status, token, user }
6. Frontend stores token in sessionStorage
7. All protected API calls send: Authorization: Bearer <token>
8. protectRouteMiddleWare checks cookie first, then Authorization header
```

---

## Payment Flow

```
Single item:
1. POST /api/booking/:productId  { priceAtThatTime, quantity }
   → creates BookingModel (status: pending)
   → creates Razorpay order with crypto.randomUUID() receipt
   → returns { id, currency, amount, bookingId }

Multi-item (frontend cart with N products):
1. Loop: POST /api/booking/:productId for each item → collect bookingIds[]

2. POST /api/booking/verify  {
       razorpay_order_id, razorpay_payment_id, razorpay_signature,
       bookingIds: ["id1", "id2", ...]   ← array supported
   }
   → HMAC-SHA256 verify: order_id|payment_id signed with RAZORPAY_KEY_SECRET
   → BookingModel.updateMany({ _id: { $in: bookingIds } }, { status: 'confirmed' })
   → responds 200 immediately
   → sends order confirmation email in background (non-blocking)
```

---

## Security

| Feature              | Implementation                                                                                  |
| -------------------- | ----------------------------------------------------------------------------------------------- |
| Password hashing     | bcrypt (12 rounds) — one-way, safe if DB is leaked                                              |
| JWT auth             | Signed with dedicated `JWT_SECRET`; 7-day expiry; accepted via httpOnly cookie OR Bearer header |
| OTP flow             | OTP sent by email only — **never returned in API response**                                     |
| Rate limiting        | Login + forgot-password: 2 requests per 2 minutes per IP                                        |
| Security headers     | `helmet` — sets CSP, HSTS, X-Frame-Options, etc.                                                |
| XSS protection       | Global `xss` middleware sanitizes all string fields in request body                             |
| CORS                 | Specific origin only; `credentials: true`; pre-flight `OPTIONS` handled                         |
| Payment verification | HMAC-SHA256 signature check on all Razorpay callbacks                                           |
| Auth guards          | GET /booking and DELETE/PATCH /product all require authentication                               |

---

## Email — SendGrid Setup

1. Create account at [sendgrid.com](https://sendgrid.com)
2. **Settings → Sender Authentication → Single Sender Verification** — verify your sender email
3. **Settings → API Keys → Create API Key** — Mail Send, Full Access
4. Add `SENDGRID_API_KEY` and `SENDER_EMAIL` to Render environment variables
5. Test:

```bash
curl -X POST https://api.sendgrid.com/v3/mail/send \
  -H "Authorization: Bearer SG.your_key" \
  -H "Content-Type: application/json" \
  -d '{"personalizations":[{"to":[{"email":"test@example.com"}]}],
       "from":{"email":"your_verified@example.com"},
       "subject":"Test","content":[{"type":"text/plain","value":"Works!"}]}'
```

---

## Deployment (Render)

1. Push to GitHub
2. New Web Service → connect repo
3. Build command: `npm install`
4. Start command: `npm start`
5. Set all environment variables in Render dashboard — **use `JWT_SECRET` not just `SECRET_KEY`**
6. `ALLOWED_ORIGIN` must match frontend URL exactly — no trailing slash

---

## Running Tests

```bash
npm test                              # all suites (requires MongoDB Atlas connection)
npx jest __tests__/auth.test.js       # single suite
npx jest --forceExit                  # force quit after done
```

| Test File          | What it covers                                                                                                |
| ------------------ | ------------------------------------------------------------------------------------------------------------- |
| `auth.test.js`     | Signup validation, bcrypt login, JWT expiry claim, wrong-password 404, status:failure on error                |
| `booking.test.js`  | 401 for unauthenticated GET /booking, 401 for non-admin, price validation, signature verify, bookingIds array |
| `password.test.js` | Forgot password (unknown email, 200 success, OTP NOT in response), reset (wrong OTP, missing body)            |
| `products.test.js` | Categories, product list, select/sort query fix, DELETE 401, PATCH 401, /route removed                        |
| `reviews.test.js`  | GET pagination, POST validation, logout GET+POST                                                              |

---

## Scaler Curriculum Coverage

Cross-referenced against the `ec-1_Intro_to_nodeJS` lecture series.

| Concept                                       | Lecture             | Status                                                              |
| --------------------------------------------- | ------------------- | ------------------------------------------------------------------- |
| Node.js runtime, V8 engine, npm               | Lec-1               | ✅ foundation of entire backend                                     |
| `fs` module — file read                       | Lec-1               | ✅ reads `otp.html` + `orderConfirmation.html` templates            |
| `path` module — `join`, `__dirname`           | Lec-1               | ✅ `path.join(__dirname, ...)` in `BookingRouter`, `AuthController` |
| `http` module — raw server                    | Lec-1               | ✅ abstracted via Express                                           |
| npm / `package.json` / semver                 | Lec-1               | ✅                                                                  |
| Express.js setup + `app.listen`               | Lec-2               | ✅                                                                  |
| CRUD via HTTP methods (GET/POST/PATCH/DELETE) | Lec-2               | ✅ all verbs used                                                   |
| `req.params` / `req.query` / `req.body`       | Lec-2               | ✅                                                                  |
| `res.status().json()` response format         | Lec-2               | ✅ `{ status, message, data }` shape                                |
| nodemon dev tooling                           | Lec-2               | ✅                                                                  |
| Custom middleware `(req, res, next)`          | Lec-3               | ✅ auth, body-check, XSS                                            |
| `express.Router()` modularisation             | Lec-3               | ✅ 5 routers                                                        |
| `app.use()` router mounting                   | Lec-3               | ✅                                                                  |
| `dotenv` / environment variables              | Lec-3               | ✅                                                                  |
| MongoDB / Mongoose connect                    | Lec-3               | ✅ Atlas cluster                                                    |
| Mongoose Schema + Model                       | Lec-3               | ✅ 4 models                                                         |
| Schema field types, `enum`, `required`        | Lec-3               | ✅                                                                  |
| `{ timestamps: true }`                        | Lec-3               | ✅ `UserModel` + `BookingModel`                                     |
| `Model.create()` / `find()` / `findById()`    | Lec-3               | ✅                                                                  |
| `populate()` — document joins                 | Lec-3               | ✅ bookings → product + user                                        |
| JWT authentication                            | Beyond lectures     | ✅ cookie + Bearer header                                           |
| bcrypt password hashing                       | Beyond lectures     | ✅ 12 rounds + AES migration                                        |
| Razorpay payment + HMAC verify                | Beyond lectures     | ✅                                                                  |
| Email via SendGrid HTTP API (axios)           | Beyond lectures     | ✅ REST API — avoids SMTP port 465 blocked on Render                |
| Rate limiting (`express-rate-limit`)          | Beyond lectures     | ✅ login + forgot-password                                          |
| Security headers (`helmet`)                   | Beyond lectures     | ✅                                                                  |
| XSS sanitisation global middleware            | Beyond lectures     | ✅                                                                  |
| WebSocket real-time updates                   | Lec-1 (`ws` module) | ❌ planned v2.0                                                     |
| API versioning `/v1/`                         | —                   | ❌ planned                                                          |

---

## Changelog

### Security Fixes

**Critical**

- **#1 OTP leak** — `forgetPasswordController` no longer returns `otp` in the response body. OTP is emailed only.
- **#2/#3 Reversible encryption** — Passwords are now hashed with **bcrypt** (12 rounds) instead of AES-256-CBC. bcrypt is a one-way hash; even with the database and the secret key, passwords cannot be recovered.
- **#4 JWT no expiry** — All tokens now expire in 7 days (`expiresIn: '7d'`). Stolen tokens no longer grant permanent access.
- **#5 Open bookings endpoint** — `GET /api/booking` now requires `protectRouteMiddleWare` + `isAdminMiddleWare`. Anonymous requests return 401.
- **#6 DELETE product missing auth** — `protectRouteMiddleWare` added before `isAuthorizedMiddleWare` on `DELETE /api/product/:elementId`. Without it, `req.userId` was undefined and caused a 500.
- **#7 SECRET_KEY dual-use** — JWT now uses a dedicated `JWT_SECRET` env var. `SECRET_KEY` is retained only for legacy AES decryption during migration.

**Bugs**

- **#8 Undefined `err` in loginController** — Removed `console.log("err", err)` that referenced an out-of-scope variable (would throw ReferenceError in strict mode).
- **#9 getByIdFactory null check** — Fixed `if (elementDetails == "no element found")` → `if (!elementDetails)`. `findById` returns `null`, never that string.
- **#10 Undeclared `queryPromise`** — Fixed `queryPromise = queryResPromise.select(...)` → `queryResPromise = queryResPromise.select(...)`. The select result was previously discarded.
- **#11 Date.now() at schema load time** — All models now use `{ timestamps: true }` instead of `default: Date.now()`. The old code evaluated `Date.now()` once when the module loaded; all documents got the same timestamp.
- **#12 Array instead of single ObjectId** — `user` and `product` fields in `BookingModel` and `ReviewModel` changed from `[mongoose.Schema.ObjectId]` to `mongoose.Schema.ObjectId`. A booking/review belongs to one user and one product.
- **#13 .env.example key names** — Fixed `PUBLIC_KEY`/`PRIVATE_KEY` → `RAZORPAY_KEY_ID`/`RAZORPAY_KEY_SECRET` to match what `BookingRouter.js` reads from `process.env`.

**Code Quality**

- **#14 Debug console.logs** — Removed `console.log(rateLimiter)` from `rateLimiter.js`; all debug logs from `isAdminMiddleWare`/`isAuthorizedMiddleWare`; `console.log("I am inside get method")` from `getAllFactory`.
- **#15 Wrong status code** — `createFactory` now returns `201 Created` (was 200).
- **#16 confirmPassword in DB** — Removed `confirmPassword` from `UserModel` schema. It is a client-side validation field only.
- **#17 Debug /route endpoint** — Removed `app.get('/route', ...)` test endpoint from `app.js`.
- **#18 Missing helmet** — Added `helmet()` middleware for security response headers.
- **#19 XSS not applied globally** — Added global XSS sanitization middleware in `app.js` that recursively sanitizes all string fields in `req.body`.
- **#20 shortid deprecated** — Replaced `shortid.generate()` with `crypto.randomUUID()` (built-in Node.js 14.17+).
- **#21 PATCH route missing** — Added `PATCH /api/product/:elementId` route and `updateProductHandler` in `ProductController.js`.
- **#22 signup status field** — Fixed `status: "success"` → `status: "failure"` in the signup `catch` block.
