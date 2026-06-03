const express = require('express');
const BookingRouter = express.Router();
// Fix #20: shortid is deprecated — use built-in crypto.randomUUID() instead
const crypto = require('crypto');
const BookingModel = require('../models/BookingModel');
const { protectRouteMiddleWare, isAdminMiddleWare } = require('../controllers/AuthController');
const Razorpay = require('razorpay');
const UserModel = require('../models/UserModel');
const sendEmailHelper = require('../utils/dynamicMailSender');
const fs = require('fs');
const path = require('path');

const getRazorpayInstance = () =>
    new Razorpay({
        key_id: process.env.RAZORPAY_KEY_ID,
        key_secret: process.env.RAZORPAY_KEY_SECRET,
    });

// Load order confirmation email template
const orderTemplatePath = path.join(__dirname, '../templates/orderConfirmation.html');
const orderHtmlTemplate = fs.existsSync(orderTemplatePath)
    ? fs.readFileSync(orderTemplatePath, 'utf-8')
    : '<p>Hi #{USER_NAME}, your order of Rs. #{AMOUNT} has been confirmed. Order ID: #{ORDER_ID}</p>';

/* ── POST /api/booking/:productId ─────────────────────────────────────────── */
const initialBookingController = async (req, res) => {
    const userId = req.userId;
    const { productId } = req.params;
    const { priceAtThatTime, quantity = 1 } = req.body;

    if (!priceAtThatTime || isNaN(priceAtThatTime) || priceAtThatTime <= 0) {
        return res
            .status(400)
            .json({ status: 'failure', message: 'priceAtThatTime is required and must be > 0' });
    }

    try {
        const bookingObject = await BookingModel.create({
            user: userId,
            product: productId,
            priceAtThatTime: priceAtThatTime,
            quantity: quantity,
            status: 'pending',
        });

        const userObject = await UserModel.findById(userId);
        if (userObject) {
            userObject.bookings.push(bookingObject._id);
            await userObject.save();
        }

        const amountInPaise = Math.round(priceAtThatTime * quantity * 100);
        const options = {
            amount: amountInPaise,
            currency: 'INR',
            // Fix #20: crypto.randomUUID() replaces deprecated shortid.generate()
            receipt: crypto.randomUUID(),
            payment_capture: 1,
        };

        const orderObject = await getRazorpayInstance().orders.create(options);
        bookingObject.payment_order_id = orderObject.id;
        await bookingObject.save();

        res.status(200).json({
            status: 'success',
            message: 'Order placed successfully',
            id: orderObject.id,
            currency: orderObject.currency,
            amount: orderObject.amount,
            bookingId: bookingObject._id,
        });
    } catch (err) {
        res.status(500).json({ status: 'failure', message: err.message });
    }
};

/* ── POST /api/booking/checkout ───────────────────────────────────────────── */
// Creates all booking records and ONE combined Razorpay order so the payment
// modal shows the correct total instead of only the first item's price.
const checkoutController = async (req, res) => {
    const userId = req.userId;
    const { items } = req.body; // [{ productId, priceAtThatTime, quantity }]

    if (!Array.isArray(items) || items.length === 0) {
        return res.status(400).json({ status: 'failure', message: 'items array is required' });
    }
    for (const item of items) {
        if (
            !item.productId ||
            !item.priceAtThatTime ||
            isNaN(item.priceAtThatTime) ||
            item.priceAtThatTime <= 0
        ) {
            return res.status(400).json({
                status: 'failure',
                message: 'Each item must have productId and a valid priceAtThatTime > 0',
            });
        }
    }

    try {
        // 1. Create all booking records
        const bookings = await Promise.all(
            items.map((item) =>
                BookingModel.create({
                    user: userId,
                    product: item.productId,
                    priceAtThatTime: item.priceAtThatTime,
                    quantity: item.quantity || 1,
                    status: 'pending',
                })
            )
        );

        // 2. Push all booking IDs to the user in one update
        await UserModel.findByIdAndUpdate(userId, {
            $push: { bookings: { $each: bookings.map((b) => b._id) } },
        });

        // 3. Create ONE Razorpay order for the combined amount
        const combinedPaise = items.reduce(
            (sum, item) => sum + Math.round(item.priceAtThatTime * (item.quantity || 1) * 100),
            0
        );
        const orderObject = await getRazorpayInstance().orders.create({
            amount: combinedPaise,
            currency: 'INR',
            receipt: crypto.randomUUID(),
            payment_capture: 1,
        });

        // 4. Link every booking to this single Razorpay order ID
        await BookingModel.updateMany(
            { _id: { $in: bookings.map((b) => b._id) } },
            { $set: { payment_order_id: orderObject.id } }
        );

        res.status(200).json({
            status: 'success',
            id: orderObject.id,
            currency: orderObject.currency,
            amount: orderObject.amount, // paise — matches what Razorpay will charge
            bookingIds: bookings.map((b) => b._id),
        });
    } catch (err) {
        res.status(500).json({ status: 'failure', message: err.message });
    }
};

/* ── GET /api/booking ─────────────────────────────────────────────────────── */
const getAllBookings = async (req, res) => {
    try {
        const allBookings = await BookingModel.find()
            .populate('user', 'name email')
            .populate('product', 'name price');
        res.status(200).json({
            status: 'success',
            message: 'All bookings fetched',
            data: { allBookings },
        });
    } catch (err) {
        res.status(500).json({ status: 'failure', message: err.message });
    }
};

/* ── POST /api/booking/verify ─────────────────────────────────────────────── */
const verifyPaymentController = async (req, res) => {
    try {
        const {
            razorpay_order_id,
            razorpay_payment_id,
            razorpay_signature,
            bookingId, // single booking (legacy)
            bookingIds, // array of bookings (multi-item checkout from frontend)
        } = req.body;

        if (!razorpay_order_id || !razorpay_payment_id || !razorpay_signature) {
            return res.status(400).json({ status: 'failure', message: 'Missing payment fields' });
        }

        // Verify HMAC signature
        const body = razorpay_order_id + '|' + razorpay_payment_id;
        const expected = crypto
            .createHmac('sha256', process.env.RAZORPAY_KEY_SECRET || '')
            .update(body)
            .digest('hex');

        if (expected !== razorpay_signature) {
            return res
                .status(403)
                .json({ status: 'failure', message: 'Invalid payment signature' });
        }

        // Support both single bookingId and bookingIds array (multi-item checkout)
        const ids = bookingIds && bookingIds.length > 0 ? bookingIds : bookingId ? [bookingId] : [];

        // Mark all bookings as confirmed
        if (ids.length > 0) {
            await BookingModel.updateMany(
                { _id: { $in: ids } },
                { $set: { status: 'confirmed', payment_id: razorpay_payment_id } }
            );
        }

        // Respond immediately — don't make client wait for email
        res.status(200).json({ status: 'success', message: 'Payment verified successfully' });

        // Send confirmation email in background (fire-and-forget)
        if (ids.length > 0) {
            BookingModel.findById(ids[0])
                .then(async (booking) => {
                    const user = await UserModel.findById(req.userId);
                    if (!user || !user.email || !booking) return;
                    const amountRs = (booking.priceAtThatTime * (booking.quantity || 1)).toFixed(2);
                    const html = orderHtmlTemplate
                        .replace('#{USER_NAME}', user.name || 'Customer')
                        .replace('#{AMOUNT}', amountRs)
                        .replace('#{ORDER_ID}', razorpay_order_id)
                        .replace('#{PAYMENT_ID}', razorpay_payment_id);
                    const text = `Hi ${user.name}, your payment of Rs. ${amountRs} is confirmed. Order: ${razorpay_order_id}`;
                    return sendEmailHelper(
                        null,
                        html,
                        user.name,
                        user.email,
                        'Order Confirmation - JBE Commerce',
                        text
                    );
                })
                .catch((err) => console.error('Email send failed:', err.message));
        }
    } catch (err) {
        res.status(500).json({ status: 'failure', message: err.message });
    }
};

/* ── GET /api/booking/detail/:bookingId ──────────────────────────────────── */
// Returns a single booking that belongs to the authenticated user.
const getBookingDetailController = async (req, res) => {
    try {
        const booking = await BookingModel.findOne({
            _id: req.params.bookingId,
            user: req.userId,
        }).populate('product', 'name price productImages categories');

        if (!booking) {
            return res.status(404).json({ status: 'failure', message: 'Order not found' });
        }
        res.status(200).json({ status: 'success', data: booking });
    } catch (err) {
        res.status(500).json({ status: 'failure', message: err.message });
    }
};

/* ── GET /api/booking/my-orders ───────────────────────────────────────────── */
// Returns all bookings for the currently authenticated user, newest first.
// Supports optional ?status= filter (confirmed|pending|failed).
const getMyOrdersController = async (req, res) => {
    try {
        const filter = { user: req.userId };
        if (req.query.status) filter.status = req.query.status;

        const orders = await BookingModel.find(filter)
            .populate('product', 'name price productImages categories')
            .sort({ createdAt: -1 });

        res.status(200).json({ status: 'success', data: orders });
    } catch (err) {
        res.status(500).json({ status: 'failure', message: err.message });
    }
};

// Static routes must come before /:productId to avoid route conflicts
BookingRouter.post('/checkout', protectRouteMiddleWare, checkoutController);
BookingRouter.post('/verify', protectRouteMiddleWare, verifyPaymentController);
BookingRouter.get('/my-orders', protectRouteMiddleWare, getMyOrdersController);
BookingRouter.get('/detail/:bookingId', protectRouteMiddleWare, getBookingDetailController);
BookingRouter.post('/:productId', protectRouteMiddleWare, initialBookingController);
// Fix #5: GET /api/booking is admin-only
BookingRouter.get('/', protectRouteMiddleWare, isAdminMiddleWare, getAllBookings);

module.exports = BookingRouter;
