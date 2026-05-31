# JBE Commerce — Backend API

Express.js + MongoDB REST API powering the JBE Commerce e-commerce platform.

| | |
|---|---|
| **Live API URL** | https://ecom-backend-3sh8.onrender.com |
| **Frontend URL** | https://jbe-commerceapp.netlify.app |
| **Repo** | https://github.com/Jayabharathreddys/E-com-Backend-Project |
| **DB** | MongoDB Atlas — `atlascluster.iw56sdc.mongodb.net` |

---

## Tech Stack

| Layer | Technology |
|-------|-----------|
| Runtime | Node.js 18+ |
| Framework | Express.js |
| Database | MongoDB Atlas (Mongoose ODM) |
| Authentication | JWT — httpOnly cookie + Bearer token header |
| Password security | AES-256-CBC (key derived from SECRET_KEY) |
| Email | SendGrid via Nodemailer |
| Payments | Razorpay (lazy init) |
| Rate limiting | express-rate-limit |
| Security | xss sanitization, CORS with credentials |
| Testing | Jest + Supertest |
| Deployment | Render (Web Service) |

---

## Quick Start

### 1. Install dependencies
```bash
npm install
```

### 2. Create `.env`
```env
PORT=3001
DB_USER=your_mongo_user
DB_PASSWORD=your_mongo_password
DB_CLUSTER=yourcluster.mongodb.net
SECRET_KEY=any-strong-secret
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

| Variable | Required | Description |
|----------|:--------:|-------------|
| `PORT` | No | Server port (default 3001) |
| `DB_USER` | Yes | MongoDB Atlas username |
| `DB_PASSWORD` | Yes | MongoDB Atlas password |
| `DB_CLUSTER` | Yes | Cluster hostname e.g. `atlascluster.iw56sdc.mongodb.net` |
| `SECRET_KEY` | Yes | JWT signing secret AND AES encryption key derivation |
| `SENDGRID_API_KEY` | Yes | SendGrid API key (starts with `SG.`) |
| `SENDER_EMAIL` | Yes | Verified sender email in SendGrid |
| `RAZORPAY_KEY_ID` | Yes | Razorpay public key |
| `RAZORPAY_KEY_SECRET` | Yes | Razorpay secret key (used for HMAC verify) |
| `ALLOWED_ORIGIN` | Yes | Frontend URL for CORS — **no trailing slash** |

> **Critical:** `ALLOWED_ORIGIN` must exactly match the browser origin (e.g. `https://jbe-commerceapp.netlify.app` — no `/` at end).

---

## API Endpoints

### Auth — `/api/auth`

| Method | Route | Auth | Rate Limited | Description |
|--------|-------|:----:|:---:|-------------|
| POST | `/signup` | No | No | Register user — encrypts password with AES |
| POST | `/login` | No | Yes | Authenticate — sets cookie + returns token in body |
| PATCH | `/forgetpassword` | No | Yes | Send OTP to email |
| PATCH | `/resetPassword/:userId` | No | No | Reset password with OTP |
| GET | `/logout` | No | No | Clear JWT cookie |
| POST | `/logout` | No | No | Clear JWT cookie (used by frontend Navbar) |

### Products — `/api/product`

| Method | Route | Auth | Description |
|--------|-------|:----:|-------------|
| GET | `/` | No | All products |
| GET | `/categories` | No | Category list |
| GET | `/:productId` | No | Single product |
| POST | `/` | Admin | Create product |
| PATCH | `/:productId` | Admin | Update product |
| DELETE | `/:productId` | Admin | Delete product |

### Bookings — `/api/booking`

| Method | Route | Auth | Description |
|--------|-------|:----:|-------------|
| POST | `/verify` | Yes | Verify Razorpay payment signature; marks booking confirmed; sends email receipt |
| POST | `/:productId` | Yes | Initiate Razorpay order; creates pending booking |
| GET | `/` | No | All bookings (admin) |

> `/verify` must be declared before `/:productId` in the router to avoid route conflict.

### Reviews — `/api/review`

| Method | Route | Auth | Description |
|--------|-------|:----:|-------------|
| POST | `/:productId` | Yes | Add review (rating 1–5 required) |
| GET | `/:productId` | No | Get paginated reviews — `?page=1&limit=10` |

### Users — `/api/user`

| Method | Route | Auth | Description |
|--------|-------|:----:|-------------|
| GET | `/` | Admin | All users |
| GET | `/:userId` | Yes | Single user |
| POST | `/` | Admin | Create user |
| DELETE | `/:userId` | Admin | Delete user |

---

## Authentication Flow

```
1. POST /api/auth/login  { email, password }
2. Server decrypts stored password, compares
3. Signs JWT with SECRET_KEY
4. Sets httpOnly cookie (sameSite=none, secure=true for cross-origin)
5. Returns token in response body: { status, token, user }
6. Frontend stores token in sessionStorage
7. All protected API calls send: Authorization: Bearer <token>
8. protectRouteMiddleWare checks cookie first, then Authorization header
```

---

## Payment Flow

```
1. POST /api/booking/:productId  { priceAtThatTime, quantity }
   → creates BookingModel (status: pending)
   → creates Razorpay order
   → returns { id, currency, amount, bookingId }

2. POST /api/booking/verify  { razorpay_order_id, razorpay_payment_id,
                               razorpay_signature, bookingId }
   → HMAC-SHA256 verify: order_id|payment_id signed with RAZORPAY_KEY_SECRET
   → updates booking status to 'confirmed'
   → responds 200 immediately
   → sends order confirmation email in background (non-blocking)
```

---

## Security

| Feature | Implementation |
|---------|---------------|
| JWT auth | Signed with SECRET_KEY; accepted via httpOnly cookie OR Bearer header |
| Password encryption | AES-256-CBC with key/IV derived from SECRET_KEY (stable across restarts) |
| Rate limiting | Login: 2 requests per 2 minutes per IP |
| XSS protection | `xss` package sanitizes user input |
| CORS | Specific origin only; `credentials: true`; wildcard `*` header removed |
| Payment verification | HMAC-SHA256 signature check on all Razorpay callbacks |

---

## Email — SendGrid Setup

1. Create account at [sendgrid.com](https://sendgrid.com)
2. **Settings → Sender Authentication → Single Sender Verification** — verify your sender email
3. **Settings → API Keys → Create API Key** — Mail Send, Full Access
4. Add `SENDGRID_API_KEY` and `SENDER_EMAIL` to Render environment variables
5. Test with curl:
```bash
curl -X POST https://api.sendgrid.com/v3/mail/send \
  -H "Authorization: Bearer SG.your_key" \
  -H "Content-Type: application/json" \
  -d '{"personalizations":[{"to":[{"email":"test@example.com"}]}],
       "from":{"email":"your_verified_sender@example.com"},
       "subject":"Test","content":[{"type":"text/plain","value":"Works!"}]}'
# 202 = success, 401 = bad key, 403 = sender not verified
```

---

## Deployment (Render)

1. Push to GitHub
2. New Web Service → connect repo
3. Build command: `npm install`
4. Start command: `npm start`
5. Set all environment variables in Render dashboard
6. `ALLOWED_ORIGIN` must match frontend URL exactly — **no trailing slash**

---

## Running Tests

```bash
npm test                              # all suites (requires MongoDB Atlas connection)
npx jest __tests__/auth.test.js       # single suite
npx jest --forceExit                  # force quit after done
```

| Test File | Tests | What it covers |
|-----------|------:|----------------|
| `__tests__/auth.test.js` | 8 | Signup validation, login success/fail, cookie set, logout |
| `__tests__/reviews.test.js` | 6 | GET pagination, POST validation, logout (GET+POST) |
| `__tests__/booking.test.js` | 7 | Auth guard (401), price validation, signature verify, GET all |
| `__tests__/password.test.js` | 9 | Forgot password (unknown email, success), reset (wrong OTP, full flow) |
| `__tests__/products.test.js` | varies | Product CRUD, categories |

> Rate limiter is mocked in `auth.test.js` and `password.test.js` via `jest.mock('../src/utils/rateLimiter')` to prevent 429 responses in test runs.
