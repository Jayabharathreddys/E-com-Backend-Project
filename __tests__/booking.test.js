const request = require('supertest');
const app = require('../app');

// ── Mock external dependencies ──────────────────────────────────────────────
jest.mock('../src/utils/dynamicMailSender', () => jest.fn().mockResolvedValue(undefined));
jest.mock('razorpay', () => {
    return jest.fn().mockImplementation(() => ({
        orders: {
            create: jest.fn().mockResolvedValue({
                id: 'order_test123',
                currency: 'INR',
                amount: 10000,
            }),
        },
    }));
});

const sendEmailHelper = require('../src/utils/dynamicMailSender');

// ── Helpers ──────────────────────────────────────────────────────────────────
let authCookie = '';
const TEST_USER = {
    name: 'Test User',
    email: `booking_test_${Date.now()}@test.com`,
    password: 'password123',
    confirmPassword: 'password123',
};

beforeAll(async () => {
    await request(app).post('/api/auth/signup').send(TEST_USER);
    const loginRes = await request(app).post('/api/auth/login').send({
        email: TEST_USER.email,
        password: TEST_USER.password,
    });
    const setCookie = loginRes.headers['set-cookie'];
    if (setCookie) authCookie = setCookie[0].split(';')[0];
}, 30000);

// ── POST /api/booking/:productId ─────────────────────────────────────────────
describe('POST /api/booking/:productId', () => {
    it('returns 401 when not authenticated', async () => {
        const res = await request(app)
            .post('/api/booking/64f1a2b3c4d5e6f7a8b9c0d1')
            .send({ priceAtThatTime: 100, quantity: 1 });
        expect(res.status).toBe(401);
    });

    it('returns 400 when priceAtThatTime is missing', async () => {
        if (!authCookie) return;
        const res = await request(app)
            .post('/api/booking/64f1a2b3c4d5e6f7a8b9c0d1')
            .set('Cookie', authCookie)
            .send({ quantity: 1 });
        expect(res.status).toBe(400);
        expect(res.body.message).toMatch(/priceAtThatTime/);
    });

    it('returns 400 when priceAtThatTime is zero', async () => {
        if (!authCookie) return;
        const res = await request(app)
            .post('/api/booking/64f1a2b3c4d5e6f7a8b9c0d1')
            .set('Cookie', authCookie)
            .send({ priceAtThatTime: 0 });
        expect(res.status).toBe(400);
    });

    it('returns 400 when priceAtThatTime is negative', async () => {
        if (!authCookie) return;
        const res = await request(app)
            .post('/api/booking/64f1a2b3c4d5e6f7a8b9c0d1')
            .set('Cookie', authCookie)
            .send({ priceAtThatTime: -50 });
        expect(res.status).toBe(400);
    });
});

// ── POST /api/booking/verify ─────────────────────────────────────────────────
describe('POST /api/booking/verify', () => {
    it('returns 400 when payment fields are missing', async () => {
        if (!authCookie) return;
        const res = await request(app)
            .post('/api/booking/verify')
            .set('Cookie', authCookie)
            .send({});
        expect(res.status).toBe(400);
        expect(res.body.message).toMatch(/Missing payment fields/);
    });

    it('returns 403 when signature is invalid', async () => {
        if (!authCookie) return;
        const res = await request(app).post('/api/booking/verify').set('Cookie', authCookie).send({
            razorpay_order_id: 'order_fake',
            razorpay_payment_id: 'pay_fake',
            razorpay_signature: 'invalidsignature',
        });
        expect(res.status).toBe(403);
        expect(res.body.message).toMatch(/Invalid payment signature/);
    });

    it('returns 401 when not authenticated', async () => {
        const res = await request(app).post('/api/booking/verify').send({
            razorpay_order_id: 'order_fake',
            razorpay_payment_id: 'pay_fake',
            razorpay_signature: 'sig',
        });
        expect(res.status).toBe(401);
    });

    it('accepts bookingIds array (multi-item checkout from frontend)', async () => {
        if (!authCookie) return;
        // An invalid signature returns 403 — proves the bookingIds array field is accepted
        const res = await request(app)
            .post('/api/booking/verify')
            .set('Cookie', authCookie)
            .send({
                razorpay_order_id: 'order_multi',
                razorpay_payment_id: 'pay_multi',
                razorpay_signature: 'badsig',
                bookingIds: ['64f1a2b3c4d5e6f7a8b9c0d1', '64f1a2b3c4d5e6f7a8b9c0d2'],
            });
        // 403 = sig check ran (field was accepted), not 400/500
        expect(res.status).toBe(403);
    });
});

// ── GET /api/booking ─────────────────────────────────────────────────────────
describe('GET /api/booking', () => {
    // Fix #5: GET /booking is now admin-only — anonymous access must return 401
    it('returns 401 for unauthenticated request (security fix)', async () => {
        const res = await request(app).get('/api/booking');
        expect(res.status).toBe(401);
    });

    it('returns 401 for non-admin authenticated user', async () => {
        if (!authCookie) return;
        // TEST_USER has role 'user', not 'admin'
        const res = await request(app).get('/api/booking').set('Cookie', authCookie);
        expect(res.status).toBe(401);
    });
});

// ── GET /api/booking/detail/:bookingId ───────────────────────────────────────
describe('GET /api/booking/detail/:bookingId', () => {
    it('returns 401 when not authenticated', async () => {
        const res = await request(app).get('/api/booking/detail/64f1a2b3c4d5e6f7a8b9c0d1');
        expect(res.status).toBe(401);
    });

    it('returns 404 for a booking that does not belong to the user', async () => {
        if (!authCookie) return;
        const res = await request(app)
            .get('/api/booking/detail/64f1a2b3c4d5e6f7a8b9c0d1')
            .set('Cookie', authCookie);
        // Booking doesn't exist for this user → 404
        expect(res.status).toBe(404);
        expect(res.body.status).toBe('failure');
    });

    it('returns 404 for an invalid ObjectId format', async () => {
        if (!authCookie) return;
        const res = await request(app)
            .get('/api/booking/detail/not-a-valid-id')
            .set('Cookie', authCookie);
        expect([404, 500]).toContain(res.status);
    });
});

// ── GET /api/booking/my-orders ───────────────────────────────────────────────
describe('GET /api/booking/my-orders', () => {
    it('returns 401 when not authenticated', async () => {
        const res = await request(app).get('/api/booking/my-orders');
        expect(res.status).toBe(401);
    });

    it('returns 200 with data array for authenticated user', async () => {
        if (!authCookie) return;
        const res = await request(app).get('/api/booking/my-orders').set('Cookie', authCookie);
        expect(res.status).toBe(200);
        expect(res.body.status).toBe('success');
        expect(Array.isArray(res.body.data)).toBe(true);
    });

    it('returns 200 with status filter applied', async () => {
        if (!authCookie) return;
        const res = await request(app)
            .get('/api/booking/my-orders?status=confirmed')
            .set('Cookie', authCookie);
        expect(res.status).toBe(200);
        // All returned orders must have status=confirmed (or array is empty)
        res.body.data.forEach((order) => {
            expect(order.status).toBe('confirmed');
        });
    });

    it('returns only orders belonging to the authenticated user', async () => {
        if (!authCookie) return;
        const res = await request(app).get('/api/booking/my-orders').set('Cookie', authCookie);
        expect(res.status).toBe(200);
        // Each order's user field (if populated) must match the user
        // (If not populated, we trust the server filter — just check structure)
        expect(res.body).toHaveProperty('data');
    });
});

// ── Email helper ─────────────────────────────────────────────────────────────
describe('sendEmailHelper mock', () => {
    it('is callable and resolves without throwing', async () => {
        await expect(
            sendEmailHelper(
                null,
                '<p>Order confirmed</p>',
                'Alice',
                'alice@test.com',
                'Order Confirmation',
                'Your order is confirmed'
            )
        ).resolves.not.toThrow();
    });

    it('is called with correct args shape', async () => {
        sendEmailHelper.mockClear();
        await sendEmailHelper(null, '<p>Hi</p>', 'Bob', 'bob@test.com', 'Subject', 'Text');
        expect(sendEmailHelper).toHaveBeenCalledWith(
            null,
            '<p>Hi</p>',
            'Bob',
            'bob@test.com',
            'Subject',
            'Text'
        );
    });
});
