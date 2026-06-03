const express = require('express');
const dotenv = require('dotenv');
const mongoose = require('mongoose');
const cookieParser = require('cookie-parser');
const cors = require('cors');
const helmet = require('helmet'); // Fix #18: security headers
const xss = require('xss');

dotenv.config();

const corsConfig = {
    origin: process.env.ALLOWED_ORIGIN || 'http://localhost:5173',
    credentials: true,
};

const { PORT, DB_PASSWORD, DB_USER, DB_CLUSTER } = process.env;

const dbURL = `mongodb+srv://${DB_USER}:${DB_PASSWORD}@${DB_CLUSTER || 'cluster0.jdq8n60.mongodb.net'}/?retryWrites=true&w=majority`;

mongoose
    .connect(dbURL)
    .then(() => console.log('connected to db'))
    .catch((err) => console.error('DB connection error:', err));

const app = express();

// Trust Render's (and other reverse-proxy) X-Forwarded-For header so that
// express-rate-limit can identify real client IPs correctly.
// '1' means trust the first proxy hop only.
app.set('trust proxy', 1);

// ── Security middleware ───────────────────────────────────────────────────────

// Fix #18: helmet sets secure HTTP response headers
app.use(helmet());

app.use(cors(corsConfig));
app.options('*', cors(corsConfig));

app.use(express.json());
app.use(cookieParser());

// Fix #19: XSS sanitization applied globally to all string fields in request body.
// Recursively sanitizes every string value so no controller has to do it individually.
app.use((req, _res, next) => {
    if (req.body && typeof req.body === 'object') {
        const sanitize = (obj) => {
            for (const key of Object.keys(obj)) {
                if (typeof obj[key] === 'string') {
                    obj[key] = xss(obj[key]);
                } else if (obj[key] && typeof obj[key] === 'object') {
                    sanitize(obj[key]);
                }
            }
        };
        sanitize(req.body);
    }
    next();
});

// Fix #17: Removed /route debug/test endpoint that exposed XSS sanitization
// behaviour and served no production purpose.

// ── Routers ───────────────────────────────────────────────────────────────────
const UserRouter = require('./src/routers/UserRouter');
const ProductRouter = require('./src/routers/ProductRouter');
const AuthRouter = require('./src/routers/AuthRouter');
const BookingRouter = require('./src/routers/BookingRouter');
const ReviewRouter = require('./src/routers/ReviewRouter');

app.use('/api/user', UserRouter);
app.use('/api/product', ProductRouter);
app.use('/api/auth', AuthRouter);
app.use('/api/booking', BookingRouter);
app.use('/api/review', ReviewRouter);

// ── 404 catch-all ─────────────────────────────────────────────────────────────
app.use(function (req, res) {
    res.status(404).json({ status: 'failure', message: 'route not found' });
});

if (require.main === module) {
    app.listen(PORT, () => console.log(`server is listening to port ${PORT}`));
}

module.exports = app;
