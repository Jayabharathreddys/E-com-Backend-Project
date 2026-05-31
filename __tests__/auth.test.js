const request = require("supertest");
const jwt = require("jsonwebtoken");

// Mock rate limiter so login tests never get 429
jest.mock("../src/utils/rateLimiter", () => (req, res, next) => next());

const app = require("../app");

// Use a unique email per test run to avoid duplicate key errors
const uniqueEmail = `testuser_${Date.now()}@test.com`;

// ── Signup ────────────────────────────────────────────────────────────────────
describe("POST /api/auth/signup", () => {
    it("returns 400 if password is missing", async () => {
        const res = await request(app)
            .post("/api/auth/signup")
            .send({ name: "Test User", email: "missing@test.com" });
        expect(res.status).toBe(400);
        expect(res.body.status).toBe("failure");
    });

    it("returns 400 if passwords do not match", async () => {
        const res = await request(app)
            .post("/api/auth/signup")
            .send({
                name:            "Test User",
                email:           `mismatch_${Date.now()}@test.com`,
                password:        "pass1234",
                confirmPassword: "different",
            });
        expect(res.status).toBe(400);
        expect(res.body.status).toBe("failure");
        expect(res.body.message).toMatch(/do not match/i);
    });

    it("creates a new user successfully", async () => {
        const res = await request(app)
            .post("/api/auth/signup")
            .send({
                name:            "Test User",
                email:           uniqueEmail,
                password:        "Test@1234",
                confirmPassword: "Test@1234",
            });
        expect(res.status).toBe(201);
        expect(res.body.status).toBe("success");
        expect(res.body.message).toBe("user created successfully");
    });

    // Fix #22: status field in catch block was incorrectly "success"
    it("returns status:failure (not status:success) on error", async () => {
        // Trigger duplicate key error
        const res = await request(app)
            .post("/api/auth/signup")
            .send({
                name:            "Test User",
                email:           uniqueEmail, // duplicate
                password:        "Test@1234",
                confirmPassword: "Test@1234",
            });
        expect(res.status).toBe(500);
        expect(res.body.status).toBe("failure");  // was "success" before fix
    });

    // Fix #16: confirmPassword should not be stored in DB
    it("does not return confirmPassword in signup response", async () => {
        const res = await request(app)
            .post("/api/auth/signup")
            .send({
                name:            "No Confirm Test",
                email:           `noconfirm_${Date.now()}@test.com`,
                password:        "Test@1234",
                confirmPassword: "Test@1234",
            });
        if (res.status === 201) {
            expect(res.body.user).not.toHaveProperty("confirmPassword");
        }
    });
});

// ── Login ─────────────────────────────────────────────────────────────────────
describe("POST /api/auth/login", () => {
    it("returns 404 for non-existent user", async () => {
        const res = await request(app)
            .post("/api/auth/login")
            .send({ email: "nonexistent@test.com", password: "wrongpassword" });
        expect(res.status).toBe(404);
        expect(res.body.status).toBe("failure");
    });

    it("returns 404 if email is missing", async () => {
        const res = await request(app)
            .post("/api/auth/login")
            .send({ password: "somepassword" });
        expect(res.status).toBe(404);
    });

    it("returns 200 and sets JWT cookie for valid credentials (bcrypt login)", async () => {
        // Sign up a fresh user
        const email = `logintest_${Date.now()}@test.com`;
        await request(app)
            .post("/api/auth/signup")
            .send({ name: "Login Tester", email, password: "Test@1234", confirmPassword: "Test@1234" });

        // Login with same credentials — bcrypt.compare must work correctly
        const res = await request(app)
            .post("/api/auth/login")
            .send({ email, password: "Test@1234" });

        expect(res.status).toBe(200);
        expect(res.body.status).toBe("success");
        expect(res.headers["set-cookie"]).toBeDefined();
        expect(res.body.token).toBeTruthy();
    });

    // Fix #4: JWT must have an expiry
    it("returns a JWT token with an expiry (expiresIn: 7d)", async () => {
        const email = `jwtexpiry_${Date.now()}@test.com`;
        await request(app)
            .post("/api/auth/signup")
            .send({ name: "JWT Test", email, password: "Test@1234", confirmPassword: "Test@1234" });

        const res = await request(app)
            .post("/api/auth/login")
            .send({ email, password: "Test@1234" });

        expect(res.status).toBe(200);
        const token = res.body.token;
        expect(token).toBeTruthy();

        // Decode without verifying to check the exp claim exists
        const decoded = jwt.decode(token);
        expect(decoded).toHaveProperty("exp");
        // exp should be ~7 days from now (within 1 minute tolerance)
        const sevenDaysMs = 7 * 24 * 60 * 60;
        const diffSeconds = decoded.exp - Math.floor(Date.now() / 1000);
        expect(diffSeconds).toBeGreaterThan(sevenDaysMs - 60);
        expect(diffSeconds).toBeLessThanOrEqual(sevenDaysMs + 60);
    });

    // Migration: users with legacy AES passwords can still log in (migrated to bcrypt on success)
    it("accepts login for AES-encrypted legacy user and migrates to bcrypt", async () => {
        const { encrypt } = require("../src/utils/encryptionUtil");
        const UserModel   = require("../src/models/UserModel");
        const legacyEmail = `legacy_${Date.now()}@test.com`;
        const plainPwd    = "LegacyPass1";

        // Insert a user with the old AES-encrypted password directly into DB
        await UserModel.create({
            name:     "Legacy User",
            email:    legacyEmail,
            password: encrypt(plainPwd),  // old AES format
        });

        const res = await request(app)
            .post("/api/auth/login")
            .send({ email: legacyEmail, password: plainPwd });

        expect(res.status).toBe(200);
        expect(res.body.status).toBe("success");

        // After login, password in DB should now be bcrypt
        const migrated = await UserModel.findOne({ email: legacyEmail });
        expect(migrated.password.startsWith("$2")).toBe(true);
    });

    // Fix #8: wrong password should return 404, not crash (was referencing `err` out of scope)
    it("returns 404 for wrong password without crashing", async () => {
        const email = `wrongpwd_${Date.now()}@test.com`;
        await request(app)
            .post("/api/auth/signup")
            .send({ name: "Wrong Pwd", email, password: "correct123", confirmPassword: "correct123" });

        const res = await request(app)
            .post("/api/auth/login")
            .send({ email, password: "wrongpassword" });

        expect(res.status).toBe(404);
        expect(res.body.status).toBe("failure");
        expect(res.body.message).toMatch(/incorrect/i);
    });
});
