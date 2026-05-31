const { rateLimit } = require('express-rate-limit');

const rateLimiter = rateLimit({
    windowMs: 2 * 60 * 1000, // 2 minutes
    max: 2,                   // limit each IP to 2 requests per window
    message: 'Too many requests from this IP. Please try again after 2 minutes.',
});

// Fix #14: removed console.log(rateLimiter) that logged the middleware object on every startup

module.exports = rateLimiter;
