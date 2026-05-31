const request = require("supertest");
const app = require("../app");

describe("GET /api/product/categories", () => {
    it("returns 200 with categories array", async () => {
        const res = await request(app).get("/api/product/categories");
        expect(res.status).toBe(200);
        expect(res.body).toHaveProperty("data");
        expect(Array.isArray(res.body.data)).toBe(true);
        expect(res.body.data).toContain("electronics");
        expect(res.body.data).toContain("jewelery");
    });

    it("returns 4 categories", async () => {
        const res = await request(app).get("/api/product/categories");
        expect(res.body.data.length).toBe(4);
    });
});

describe("GET /api/product", () => {
    it("returns 200 with success status", async () => {
        const res = await request(app).get("/api/product");
        expect(res.status).toBe(200);
        expect(res.body.status).toBe("success");
    });

    it("returns message array of products", async () => {
        const res = await request(app).get("/api/product");
        expect(Array.isArray(res.body.message)).toBe(true);
    });

    it("each product has required fields", async () => {
        const res = await request(app).get("/api/product");
        const products = res.body.message;
        if (products.length > 0) {
            const product = products[0];
            expect(product).toHaveProperty("name");
            expect(product).toHaveProperty("price");
            expect(product).toHaveProperty("categories");
            expect(product).toHaveProperty("productImages");
        }
    });

    it("supports sort query param without crashing", async () => {
        const res = await request(app).get("/api/product?sort=price asc");
        expect(res.status).toBe(200);
    });

    // Fix #10: select query no longer crashes with undeclared queryPromise
    it("supports select query param without crashing", async () => {
        const res = await request(app).get("/api/product?select=name price");
        expect(res.status).toBe(200);
    });
});

// Fix #6: DELETE must require auth — unauthenticated request returns 401
describe("DELETE /api/product/:elementId (auth guard fix)", () => {
    it("returns 401 when not authenticated", async () => {
        const res = await request(app)
            .delete("/api/product/64f1a2b3c4d5e6f7a8b9c0d1");
        expect(res.status).toBe(401);
    });
});

// Fix #21: PATCH route now exists (was missing entirely)
describe("PATCH /api/product/:elementId (new route)", () => {
    it("returns 401 when not authenticated", async () => {
        const res = await request(app)
            .patch("/api/product/64f1a2b3c4d5e6f7a8b9c0d1")
            .send({ name: "Updated Name" });
        expect(res.status).toBe(401);
    });
});

describe("GET /api/unknown-route", () => {
    it("returns 404 for unknown routes", async () => {
        const res = await request(app).get("/api/unknown-route");
        expect(res.status).toBe(404);
        expect(res.body.status).toBe("failure");
    });
});

// Fix #17: /route debug endpoint must be removed
describe("GET /route (debug endpoint removed)", () => {
    it("returns 404 — debug endpoint no longer exists", async () => {
        const res = await request(app).get("/route?input=<script>alert(1)</script>");
        expect(res.status).toBe(404);
    });
});
