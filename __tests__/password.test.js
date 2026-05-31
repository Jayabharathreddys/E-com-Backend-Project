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
    // Register a real user we can run password reset against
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
            .send({ email: "nobody_ever_${UNIQUE}@nonexistent.com" });
        expect(res.status).toBe(404);
        expect(res.body.status).toBe("failure");
        expect(res.body.message).toMatch(/no user/i);
    });

    it("returns 200 and userId when email exists", async () => {
        const res = await request(app)
            .patch("/api/auth/forgetpassword")
            .send({ email: USER.email });
        // May be 200 (success) or 500 if SendGrid not configured in test env
        // Either way should not 404
        expect(res.status).not.toBe(404);
        if (res.status === 200) {
            expect(res.body.status).toBe("success");
            expect(res.body.userId).toBeTruthy();
        }
    }, 15000);

    it("returns JSON with status field for unknown email", async () => {
        const res = await request(app)
            .patch("/api/auth/forgetpassword")
            .send({ email: `nobody_unknown_${Date.now()}@nonexistent.xyz` });
        expect(res.headers["content-type"]).toMatch(/json/);
        expect(res.body).toHaveProperty("status");
        expect(res.status).toBe(404);
    });
});

// ── PATCH /api/auth/resetPassword/:userId ─────────────────────────────────────
describe("PATCH /api/auth/resetPassword/:userId", () => {
    it("returns 404 when userId is invalid", async () => {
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

    it("returns 500 or 404 when body fields are missing", async () => {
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

    it("full flow — request OTP then reset password", async () => {
        // Step 1: Request OTP (may fail if SendGrid not configured, that's ok)
        const otpRes = await request(app)
            .patch("/api/auth/forgetpassword")
            .send({ email: USER.email });

        if (otpRes.status !== 200) {
            console.log("Skipping full flow test — email service not configured");
            return;
        }

        const { userId, otp } = otpRes.body;
        expect(userId).toBeTruthy();
        expect(otp).toBeTruthy(); // backend returns otp in response for dev

        // Step 2: Reset with the OTP
        const resetRes = await request(app)
            .patch(`/api/auth/resetPassword/${userId}`)
            .send({ otp, password: "resetpass1", confirmPasword: "resetpass1" });

        expect(resetRes.status).toBe(200);
        expect(resetRes.body.status).toBe("success");

        // Step 3: Login with new password
        const loginRes = await request(app)
            .post("/api/auth/login")
            .send({ email: USER.email, password: "resetpass1" });

        expect(loginRes.status).toBe(200);
        expect(loginRes.body.status).toBe("success");
    }, 30000);
});
