# Challenges & Fixes — JBE Commerce

A complete log of every production issue encountered during development and deployment of the JBE Commerce full-stack app (React + Express + MongoDB), with root cause analysis and the exact fix applied.

---

## 1. Render Deploy Failed — yarn lockfile out of sync

**Symptom**

```
error Your lockfile needs to be updated, but yarn was run with --frozen-lockfile.
```

Render uses `yarn --frozen-lockfile install`. The build failed on every deploy.

**Root Cause**
`package.json` was updated (added `jest`, `supertest`, `express-rate-limit`, `shortid`) across multiple commits but `yarn.lock` was never regenerated. The last committed `yarn.lock` was from the very first commit and was missing entries for all newly added packages.

**Fix**

```bash
yarn install          # regenerate yarn.lock locally
git add yarn.lock
git commit -m "fix: update yarn.lock"
git push origin main
```

---

## 2. CORS Blocked — Trailing Slash in ALLOWED_ORIGIN

**Symptom**

```
Access-Control-Allow-Origin header value 'https://jbe-commerceapp.netlify.app/'
is not equal to the supplied origin 'https://jbe-commerceapp.netlify.app'
```

Signup and Login returned CORS errors in the browser.

**Root Cause**
The `ALLOWED_ORIGIN` env var in Render was set with a trailing slash (`/`). Browsers send the origin without a trailing slash. These must match exactly.

**Fix**
In Render → Environment Variables:

```
ALLOWED_ORIGIN = https://jbe-commerceapp.netlify.app   ← no trailing /
```

---

## 3. CORS Blocked — Wildcard Header Overriding Specific Origin

**Symptom**

```
The value of Access-Control-Allow-Origin must not be wildcard '*' when
credentials mode is 'include'.
```

**Root Cause**
`app.js` had a manual middleware after the `cors()` call that overwrote the header:

```js
app.use((req, res, next) => {
    res.setHeader('Access-Control-Allow-origin', '*'); // ← broke credentialed requests
    next();
});
```

Browsers reject `*` on credentialed (cookie/Authorization) requests.

**Fix**
Removed the wildcard middleware entirely. The `cors(corsConfig)` middleware with `credentials: true` handles it correctly.

---

## 4. "bad decrypt" Error on Login / Signup

**Symptom**

```
error:1C800064:Provider routines::bad decrypt
```

Login returned 500. Any user who had signed up could no longer log in.

**Root Cause**
`encryptionUtil.js` generated a random AES key and IV on every server start:

```js
const iv = crypto.randomBytes(16); // different on every restart
const key = crypto.randomBytes(32); // different on every restart
```

Render's free tier spins down inactive servers. On wake, new random key/IV were generated. Passwords encrypted with the old key could not be decrypted with the new key.

**Fix**
Derive stable key and IV from `SECRET_KEY` environment variable:

```js
const secret = process.env.SECRET_KEY || 'fallback';
const key = crypto.createHash('sha256').update(secret).digest(); // 32 bytes, stable
const iv = crypto.createHash('md5').update(secret).digest(); // 16 bytes, stable
```

Also deleted all existing users from MongoDB Atlas so they could re-register with the new stable key.

---

## 5. "jwt must be provided" on Pay Now

**Symptom**
Clicking Pay Now showed the error `jwt must be provided`. The booking API returned 500.

**Root Cause (A) — Cookie not sent cross-origin**
The JWT was stored as an httpOnly cookie without `SameSite=None; Secure`. Browsers block cookies on cross-origin requests (Netlify → Render) unless both flags are set.

**Root Cause (B) — Cookie set without flags; user had old cookie**
Even after adding the flags, users who logged in before the fix had an old cookie without the flags. The browser silently dropped it.

**Fix**
Two-pronged approach:

1. Added `sameSite: 'none', secure: true` to all `res.cookie()` calls:

```js
res.cookie('JWT', token, {
    maxAge: 90000000,
    httpOnly: true,
    path: '/',
    sameSite: 'none',
    secure: true,
});
```

2. Switched to **Bearer token in Authorization header** (works reliably cross-origin regardless of cookie policy):
    - `loginController` now returns `token` in the response body
    - Frontend stores it: `sessionStorage.setItem('auth_token', data.token)`
    - All protected API calls send: `Authorization: Bearer <token>`
    - `protectRouteMiddleWare` accepts **either** cookie **or** Bearer header:

```js
let jwttoken = req.cookies.JWT;
const authHeader = req.headers['authorization'];
if (!jwttoken && authHeader?.startsWith('Bearer ')) {
    jwttoken = authHeader.slice(7);
}
```

---

## 6. Razorpay "Authentication key was missing" Error

**Symptom**
Razorpay modal showed: _"Payment Failed because of a configuration error. Authentication key was missing during initialization."_

**Root Cause**
`VITE_RAZORPAY_KEY_ID` was not set in Netlify's environment variables. Vite bakes env vars at build time, so `import.meta.env.VITE_RAZORPAY_KEY_ID` was `undefined` in the built bundle.

**Fix**

1. Added `VITE_RAZORPAY_KEY_ID = rzp_test_xxx` in Netlify → Environment Variables
2. Triggered a manual redeploy (env vars are baked at build time, so a new build is required)
3. Also added `RAZORPAY_KEY_ID` and `RAZORPAY_KEY_SECRET` to Render for the backend

---

## 7. BookingModel Validation Error — 'confirmed' not in enum

**Symptom**

```
BookingModel validation failed: status: 'confirmed' is not a valid enum value for path 'status'
```

After successful payment, the verify endpoint returned 500.

**Root Cause**
`BookingModel.js` had:

```js
enum: ['pending', 'failed', 'success'];
```

The `verifyPaymentController` set `booking.status = 'confirmed'` which wasn't in the allowed list.

**Fix**
Added `'confirmed'` to the enum and also added missing schema fields:

```js
enum: ['pending', 'failed', 'success', 'confirmed'],
// Added:
payment_order_id: { type: String },
payment_id:       { type: String },
quantity:         { type: Number, default: 1 }
```

---

## 8. Pay Now Stuck on "Processing..." Indefinitely

**Symptom**
After completing Razorpay payment, the button stayed in "Processing..." state for a long time before anything happened.

**Root Cause**
The `verifyPaymentController` called `await sendEmailHelper(...)` before sending the HTTP response. SendGrid can take several seconds (or timeout) to respond. The frontend waited for the entire round-trip including email delivery.

**Fix**
Respond immediately, then fire email asynchronously (fire-and-forget):

```js
// Respond to client immediately
res.status(200).json({ status: "success", message: "Payment verified" });

// Send email in background — does not block the response
UserModel.findById(req.userId).then(user => {
    return sendEmailHelper(...);
}).catch(err => console.error("Email failed:", err.message));
```

---

## 9. Cart Not Cleared After Successful Payment

**Symptom**
After the success screen showed, navigating back to the cart still showed the old items with the correct quantity badge.

**Root Cause**
`CartProvider` held cart state in React state (in-memory). No mechanism existed to reset it after payment. `CartItems.jsx` only called `setSuccess(true)` but never cleared the cart.

**Fix**
Added `clearCart()` to `CartProvider`:

```js
const clearCart = () => {
    setCartState({});
    setTotalQuantity(0);
};
```

Called it in `CartItems.jsx` on successful payment:

```js
clearCart();
setSuccess(true);
```

---

## 10. Cart Not Cleared on Logout (Badge Persisting)

**Symptom**
After clicking Logout, the cart icon still showed the orange badge with the item count.

**Root Cause**
`handleLogout` in `Navbar.jsx` called `logout()` (which clears auth state) but did not call `clearCart()`. Cart state is separate from auth state and persists until the page is refreshed.

**Fix**

```js
const handleLogout = async () => {
    // ...
    clearCart(); // reset cart badge
    logout();
    navigate('/login');
};
```

---

## 11. "Your payment has been cancelled" Showing as an Error

**Symptom**
When the user closed the Razorpay modal, the cart page showed the error: _"Your payment has been cancelled. Try again or complete the payment later."_

**Root Cause**
Razorpay fires both `ondismiss` AND `payment.failed` when the user cancels. The `payment.failed` handler received `error.description = "Your payment has been cancelled..."` which didn't match our `'Payment cancelled'` sentinel string, so it was shown as a real error.

**Fix**
Used a unique internal sentinel `'__CANCELLED__'` and detected cancellation by `error.reason` or description:

```js
rzp.on('payment.failed', (failResp) => {
    const isCancelled =
        failResp?.error?.reason === 'payment_cancelled' ||
        (failResp?.error?.description || '').toLowerCase().includes('cancel');
    reject(new Error(isCancelled ? '__CANCELLED__' : failResp?.error?.description));
});
// In catch:
if (err.message !== '__CANCELLED__') {
    setPaymentErr(msg);
}
```

---

## 12. Wrong Amount Sent to Razorpay

**Symptom**
Razorpay order was being created for ₹1 (or a nonsensical amount) regardless of the actual product price.

**Root Cause**
`CartItems.jsx` sent `{ quantity: 1 }` to the booking API. The old `BookingRouter` used `quantity * 100` paise as the amount — so a quantity of 1 meant ₹0.01, or for 2 items ₹0.02.

**Fix**
Frontend sends the actual price:

```js
const priceAtThatTime = parseFloat(firstItem.price) || 0;
axios.post(`${urlConfig.ORDR_URL}/${productId}`,
    { priceAtThatTime, quantity: firstItem.quantity || 1 }, ...)
```

Backend uses it correctly:

```js
const amountInPaise = Math.round(priceAtThatTime * quantity * 100);
```

---

## 13. Nav Categories Empty — Wrong API Endpoint

**Symptom**
The navigation bar showed no category links. The categories API call failed in production.

**Root Cause**
`urlConfig.js` had `CATEGORIES_URL: BASE_URL + '/api/product/categories'`. In production, this pointed to the Render backend. The backend's `/api/product/categories` endpoint wasn't returning data in the format the frontend expected — `fakestoreapi.com` returns a plain array `["electronics", ...]` but the backend returned `{ data: [...] }`. Additionally the endpoint was unreliable.

**Fix**
Changed to call FakeStore API directly (same source as products):

```js
CATEGORIES_URL: 'https://fakestoreapi.com/products/categories';
```

Also fixed `AppRoutes.jsx` which was accessing `categories.data` (undefined on a plain array) — changed to pass `categories` directly.

---

## 14. White Screen / Crash on Error — useFetchData Returning null

**Symptom**
Any failed API call caused a white screen crash (JavaScript error).

**Root Cause**
`useFetchData` called `setData(null)` in the catch block. Downstream components called `.map()` or `.slice()` on `null`, throwing `TypeError: Cannot read properties of null`.

**Fix**

```js
} catch (error) {
    setError(error);
    setData(intialData);   // fall back to initial value ([] or {}) — never null
}
```

---

## 15. Cart Currency Inconsistency ($price vs Rs. price)

**Symptom**
Cart summary showed "Net Total: Rs. 92.00" but individual rows showed "$55.00", "$22.00", etc.

**Root Cause**
`CartItem.jsx` used `$` (dollar) prefix inherited from the FakeStore API data. The total was calculated and formatted with `Rs.` but individual items weren't updated.

**Fix**

```jsx
<p className="cart-item-price">Rs. {price.toFixed(2)}</p>
<p className="cart-item-total-price">Rs. {totalPrice.toFixed(2)}</p>
```

---

## 16. AppRoutes.jsx Truncated — Blank Page in Production

**Symptom**
The entire app showed a blank white page after a deploy.

**Root Cause**
`AppRoutes.jsx` was truncated mid-file at `</Rou` — the closing `</Routes>`, `</Router>`, and `export default AppRoutes` were missing. The file was corrupted during a bash heredoc write operation in an earlier session.

**Fix**
Rewrote the complete file using Python `open(..., 'w')` to avoid heredoc corruption:

```js
</Routes>
</Router>
);
};
export default AppRoutes;
```

---

## 17. CSS Files Truncated — Login/Logout Buttons Unstyled / Missing

**Symptom**
The Logout button was invisible. The Login link had no border or padding. Button alignment was broken.

**Root Cause**
`navbar.css` was truncated mid-rule at `border: 2px solid` — the `.nav-login-link` rule was cut off. This left the Login link and Logout button without any styles.

**Fix**
Rewrote `navbar.css` completely with all rules intact: `.nav-login-link`, `.nav-logout-btn`, `.nav-right`, `.cart-badge`, `.nav-greeting`.

---

## 18. Colour Too Dark — Header Contrast Issue

**Symptom**
The header/navbar background `rgb(35, 32, 204)` was very dark and harsh on the eyes.

**Fix**
Changed to a softer blue across all CSS files:

```css
/* Before */
background-color: rgb(35, 32, 204);
--color-primary: #2320cc;

/* After */
background-color: #3d5a99;
--color-primary: #3d5a99;
```

---

## 19. AuthProvider Initial State {} Instead of null

**Symptom**
Unauthenticated users could see the Pay Now button and trigger payment — the `if (!user)` guard never triggered.

**Root Cause**
`AuthProvider` initialised user as `{}` (an empty object). In JavaScript `{}` is truthy, so `if (!user)` was always `false` even when not logged in.

**Fix**

```js
const [user, setUser] = useState(() => {
    try {
        const stored = sessionStorage.getItem('auth_user');
        return stored ? JSON.parse(stored) : null; // null, not {}
    } catch {
        return null;
    }
});
```

---

## 20. File Corruption via Bash Heredoc

**Symptom**
Multiple files (`Login.jsx`, `Signup.jsx`, `RequireAuth.jsx`, `urlConfig.js`) contained null bytes (`\x00`) or CRLF line endings that caused esbuild to fail:

```
Unexpected "\x00"
```

**Root Cause**
Using bash `cat >> file << 'EOF'` and `cat > file << 'EOF'` to write JSX/JS files. Heredoc in bash is unreliable for binary-safe writes and can produce null bytes, wrong line endings, and partial overwrites.

**Fix**
All file writes changed to Python:

```python
with open('path/to/file.jsx', 'w', encoding='utf-8', newline='\n') as f:
    f.write(content)
```

---

## 21. Email Not Received After Payment

**Status:** Configuration issue — code is correct.

**Root Cause**
Either `SENDGRID_API_KEY` or `SENDER_EMAIL` not set in Render, OR the sender email is not verified in SendGrid's Sender Authentication.

**Fix Checklist**

1. Go to [app.sendgrid.com](https://app.sendgrid.com) → Settings → Sender Authentication → verify your sender email
2. Add to Render environment:
    - `SENDGRID_API_KEY = SG.xxxx`
    - `SENDER_EMAIL = your-verified@email.com`
3. Test the key with curl — expect HTTP 202:

```bash
curl -X POST https://api.sendgrid.com/v3/mail/send \
  -H "Authorization: Bearer SG.your_key" \
  -H "Content-Type: application/json" \
  -d '{"personalizations":[{"to":[{"email":"test@test.com"}]}],
       "from":{"email":"your_verified_sender@example.com"},
       "subject":"Test","content":[{"type":"text/plain","value":"Works!"}]}'
```

---

## 22. "Sending OTP..." Stuck Forever — forgetpassword Awaited Email

**Symptom**
Clicking "Forgot password?" and entering an email caused the page to show "Sending OTP..." indefinitely with no response.

**Root Cause**
Same pattern as the payment verify issue (#8): `forgetPasswordController` called `await sendEmailHelper(...)` before sending the HTTP response. If SendGrid is not configured or slow, the response never arrives and the frontend stays in loading state.

**Fix**
Save OTP to DB first, respond immediately, then send email in background:

```js
// Save OTP
user.token = otp;
user.otpExpiry = Date.now() + 1000 * 60 * 5;
await user.save();

// Respond immediately
res.status(200).json({ status: 'success', userId: user.id, otp });

// Email in background
sendEmailHelper(otp, template, user.name, user.email).catch((err) =>
    console.error('OTP email failed:', err.message)
);
```

---

## 23. Reset Password Broke Login — Plain-Text Password Saved

**Symptom**
After successfully resetting a password via the OTP flow, login with the new password failed with a "bad decrypt" error.

**Root Cause**
`resetPasswordController` saved the new password as plain text:

```js
user.password = password; // plain text!
```

But `loginController` uses `decrypt(user.password)` to compare. Decrypting plain text throws a crypto error.

**Fix**
Encrypt before saving — same as signup does:

```js
user.password = encrypt(password);
user.confirmPassword = encrypt(confirmPasword || password);
```

---

## 24. Tests Failing — Rate Limiter Returns 429 / HTML in Jest

**Symptom**

```
Expected: 200
Received: 429
```

Auth and password tests received HTTP 429 ("Too Many Requests") or `text/html` content-type instead of JSON. All assertions failed.

**Root Cause**
The rate limiter (`express-rate-limit`) shares state across test runs. After 2 login/forgetpassword calls within 2 minutes, all subsequent requests are blocked with a plain HTML 429 response.

**Fix**
Mock the rate limiter in test files so it becomes a pass-through middleware:

```js
jest.mock('../src/utils/rateLimiter', () => (req, res, next) => next());
```

This must appear **before** `require('../app')` because Jest hoists `jest.mock()` calls.

---

## 25. Tests Failing — CartProvider Named Export Missing

**Symptom**

```
Element type is invalid: expected a string or class/function but got: undefined
```

`Navbar.test.jsx` crashed immediately on render.

**Root Cause**
`CartProvider.jsx` only had a default export (`export default ContextProvider`). The test imported it as a named export: `import { CartProvider } from '../context/cart/CartProvider'`. Named import of a default-only module returns `undefined`.

**Fix**
Added named export alongside default:

```js
export { ContextProvider as CartProvider }; // for tests
export default ContextProvider;
```

---

## 26. CartItem Tests Failing — Currency Symbol and price.toFixed Error

**Symptom**

```
Unable to find element with text: $109.99
TypeError: price.toFixed is not a function
```

**Root Cause (A)** CartItem.jsx was updated to use `Rs.` but tests still checked for `$`.

**Root Cause (B)** When cart data passes `price` as a string (e.g., `'100'`), calling `price.toFixed(2)` throws because strings don't have `.toFixed`.

**Fix**
Parse price to float in CartItem.jsx:

```js
const price = parseFloat(cartData.price) || 0;
```

Update test assertions to use regex (Rs. and the number are split text nodes):

```js
expect(screen.getByText(/109\.99/)).toBeInTheDocument();
```

---

## Summary Table

| #   | Challenge                        | Category    | Root Cause                                 | Fix                                                |
| --- | -------------------------------- | ----------- | ------------------------------------------ | -------------------------------------------------- |
| 1   | Render deploy fails              | Deploy      | yarn.lock not committed                    | Regenerated + committed yarn.lock                  |
| 2   | CORS blocked — trailing slash    | CORS        | Env var had trailing `/`                   | Removed trailing slash from ALLOWED_ORIGIN         |
| 3   | CORS blocked — wildcard `*`      | CORS        | Manual middleware overrode specific origin | Removed wildcard middleware                        |
| 4   | bad decrypt on login             | Security    | Random AES key regenerated on restart      | Derive key from SECRET_KEY env var                 |
| 5   | jwt must be provided             | Auth        | httpOnly cookie blocked cross-origin       | Return token in body; send as Bearer header        |
| 6   | Razorpay missing auth key        | Config      | VITE_RAZORPAY_KEY_ID not in Netlify        | Added env var + redeployed                         |
| 7   | BookingModel enum error          | Data        | 'confirmed' not in status enum             | Added 'confirmed' to enum                          |
| 8   | Processing… stuck                | Performance | Email sending blocked HTTP response        | Respond first; email in background                 |
| 9   | Cart not cleared after payment   | UX          | No clearCart call after success            | Added clearCart() to CartProvider + called it      |
| 10  | Cart badge persists after logout | UX          | logout() didn't reset cart state           | Called clearCart() in handleLogout                 |
| 11  | Cancellation shown as error      | UX          | payment.failed fires on cancel too         | Detect cancel by reason/description                |
| 12  | Wrong Razorpay amount            | Logic       | quantity used as rupee amount              | Send priceAtThatTime; multiply × quantity × 100    |
| 13  | Nav categories empty             | Config      | Backend categories endpoint unreliable     | Use fakestoreapi directly                          |
| 14  | White screen on API error        | Crash       | useFetchData set null on error             | Fall back to initialData instead                   |
| 15  | Cart currency mismatch           | UI          | CartItem used $ symbol                     | Changed to Rs. throughout                          |
| 16  | Blank page — truncated file      | Corruption  | AppRoutes.jsx missing closing tags         | Rewrote complete file                              |
| 17  | Buttons unstyled/missing         | Corruption  | navbar.css truncated mid-rule              | Rewrote complete CSS file                          |
| 18  | Header too dark                  | UI/UX       | Dark blue #2320cc                          | Changed to softer #3d5a99                          |
| 19  | Auth guard always false          | Logic       | user initialised as `{}` (truthy)          | Changed to `null`                                  |
| 20  | Null bytes in JSX files          | Corruption  | bash heredoc unreliable                    | Use Python open() for all file writes              |
| 21  | Email not received               | Config      | SendGrid sender not verified               | Verify sender + add env vars                       |
| 22  | Sending OTP stuck forever        | Performance | forgetpassword awaited SendGrid            | Respond first; email in background                 |
| 23  | Login fails after password reset | Logic       | Plain-text password saved on reset         | Encrypt new password before saving                 |
| 24  | Tests get 429 from rate limiter  | Testing     | Rate limiter shares state across runs      | `jest.mock('../src/utils/rateLimiter')`            |
| 25  | Navbar tests crash (undefined)   | Testing     | CartProvider had no named export           | Added `export { ContextProvider as CartProvider }` |
| 26  | CartItem tests fail — $ vs Rs.   | Testing     | Tests used old currency; price as string   | Use regex; `parseFloat(cartData.price)`            |
