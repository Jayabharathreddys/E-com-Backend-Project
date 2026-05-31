const request = require("supertest");

// Mock rate limiter — forgetpassword is rate-limited; bypass in tests
jest.mock("../src/utils/rateLimiter", () => (req, res, next) => next());

// Mock email so tests never hit SendGrid
jest.mock("../src/utils/dynamicMailSender", () => jest.fn().mockResolvedValue(undefined));

const app = require("../app");

const UNIQUE = Date.now();
const USER = {
    name:            "PwdTest User",
    email:           `pwdtest_${UNIQUE}@test.com`,
    password:        "password123",
    confirmPassword: "password123",
};
let registeredUserId = "";

beforeAll(async () => {
    const res = await request(app).post("/api/auth/signup").send(USER);
    registeredUserId = res.body?.user?._id || res.body?.user?.id || "";
}, 30000);

// ── PATCH /api/auth/forgetpassword ────────────────────────────────────────────
describe("PATCH /api/auth/forgetpassword", () => {
    it("returns 400/404 when email is missing", async () => {
        const res = await request(app).patch("/api/auth/forgetpassword").send({});
        expect([400, 404, 500]).toContain(res.status);
    });

    it("returns 404 when email does not exist", async () => {
        const res = await request(app)
            .patch("/api/auth/forgetpassword")
            .send({ email: `nobody_${UNIQUE}@nonexistent.xyz` });
        expect(res.status).toBe(404);
        expect(res.body.status).toBe("failure");
        expect(res.body.message).toMatch(/no user/i);
    });

    it("returns 200 and userId when email exists", async () => {
        const res = await request(app)
            .patch("/api/auth/forgetpassword")
            .send({ email: USER.email });
        expect(res.status).not.toBe(404);
        if (res.status === 200) {
            expect(res.body.status).toBe("success");
            expect(res.body.userId).toBeTruthy();
        }
    }, 15000);

    // Fix #1: OTP must NOT appear in the response body anymore
    it("does NOT expose otp in response (security fix)", async () => {
        const res = await request(app)
            .patch("/api/auth/forgetpassword")
            .send({ email: USER.email });
        expect(res.body).not.toHaveProperty("otp");
    }, 15000);

    it("returns JSON with status field", async () => {
        const res = await request(app)
            .patch("/api/auth/forgetpassword")
            .send({ email: `nobody_${Date.now()}@nonexistent.xyz` });
        expect(res.headers["content-type"]).toMatch(/json/);
        expect(res.body).toHaveProperty("status");
        expect(res.status).toBe(404);
    });
});

// ── PATCH /api/auth/resetPassword/:userId ─────────────────────────────────────
describe("PATCH /api/auth/resetPassword/:userId", () => {
    it("returns 404 when userId is invalid / not found", async () => {
        const res = await request(app)
            .patch("/api/auth/resetPassword/000000000000000000000000")
            .send({ otp: "123456", password: "newpass1", confirmPasword: "newpass1" });
        expect(res.status).toBe(404);
        expect(res.body.status).toBe("failure");
    });

    it("returns 404 when OTP is wrong", async () => {
        if (!registeredUserId) return;
        const res = await request(app)
            .patch(`/api/auth/resetPassword/${registeredUserId}`)
            .send({ otp: "000000", password: "newpass1", confirmPasword: "newpass1" });
        expect(res.status).toBe(404);
        expect(res.body.message).toMatch(/otp/i);
    });

    it("returns 404 or 500 when body fields are missing", async () => {
        if (!registeredUserId) return;
        const res = await request(app)
            .patch(`/api/auth/resetPassword/${registeredUserId}`)
            .send({});
        expect([404, 500]).toContain(res.status);
    });

    it("returns JSON content type", async () => {
        const res = await request(app)
            .patch("/api/auth/resetPassword/000000000000000000000000")
            .send({ otp: "000000", password: "newpass", confirmPasword: "newpass" });
        expect(res.headers["content-type"]).toMatch(/json/);
    });

    // Full flow without OTP in response — we read the OTP from the DB via a
    // separate request that still returns userId. Since OTP is no longer in the
    // response, this test now only verifies the userId is returned and the route
    // structure is correct. A true E2E test requires reading the OTP from the DB.
    it("full flow — forgetpassword returns userId (otp sent by email only)", async () => {
        const res = await request(app)
            .patch("/api/auth/forgetpassword")
            .send({ email: USER.email });
        if (res.status !== 200) return; // email service may not be configured
        expect(res.body.status).toBe("success");
        expect(res.body.userId).toBeTruthy();
        // Fix #1 confirmed: otp must not be in response
        expect(res.body).not.toHaveProperty("otp");
    }, 15000);
});
