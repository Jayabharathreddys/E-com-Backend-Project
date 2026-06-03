/******all the required imports are in the same file***/
const express = require('express');
const UserModel = require('../models/UserModel');
const AdminCounterModel = require('../models/AdminCounterModel');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcrypt');
const { decrypt } = require('../utils/encryptionUtil'); // needed for AES→bcrypt migration
const promisify = require('util').promisify;
const promisifiedJWTSign = promisify(jwt.sign);
const promisifiedJWTVerify = promisify(jwt.verify);
const otpGenerator = require('../utils/generateOtp');
const xss = require('xss');
const fs = require('fs');
const path = require('path');
const sendEmailHelper = require('../utils/dynamicMailSender');

// Fix #7: Use dedicated JWT_SECRET for signing; fall back to SECRET_KEY for
// backward-compat with existing deployments that haven't set JWT_SECRET yet.
const JWT_SECRET = process.env.JWT_SECRET || process.env.SECRET_KEY;

const BCRYPT_ROUNDS = 12;

const app = express();
app.use(express.json());

const pathToOtpHTML = path.join(__dirname, '../', 'templates', 'otp.html');
const HtmlTemplateString = fs.readFileSync(pathToOtpHTML, 'utf-8');

// ── Signup ────────────────────────────────────────────────────────────────────
const signupController = async (req, res) => {
    try {
        const userObject = req.body;

        // Fix #22: Sanitize string inputs against XSS
        const name = xss(userObject.name || '').trim();
        const email = xss(userObject.email || '')
            .trim()
            .toLowerCase();

        if (!userObject.password || !userObject.confirmPassword) {
            return res
                .status(400)
                .json({ status: 'failure', message: 'password and confirmPassword are required' });
        }
        if (userObject.password !== userObject.confirmPassword) {
            return res.status(400).json({ status: 'failure', message: 'passwords do not match' });
        }

        // Fix #2: bcrypt hash instead of reversible AES encryption
        const hashedPassword = await bcrypt.hash(userObject.password, BCRYPT_ROUNDS);

        // Fix #16: do NOT store confirmPassword in the database
        // isEmailVerified defaults to false for new signups — must verify via OTP
        const otp = otpGenerator();
        const newUser = await UserModel.create({
            name,
            email,
            password: hashedPassword,
            role: 'user', // never allow caller to set role via signup
            isEmailVerified: false,
            token: otp,
            otpExpiry: Date.now() + 1000 * 60 * 10, // 10 min
        });

        res.status(201).json({
            message: 'user created successfully — check your email for a verification OTP',
            user: { _id: newUser._id, name: newUser.name, email: newUser.email },
            userId: newUser._id,
            status: 'success',
        });

        // Send verification OTP in background
        const verifyHtml = `<p>Hi ${name}, your JBE Commerce email verification OTP is: <strong>${otp}</strong>. It expires in 10 minutes.</p>`;
        sendEmailHelper(
            otp,
            verifyHtml.replace('#{OTP}', otp).replace('#{USER_NAME}', name),
            name,
            email,
            'Verify your JBE Commerce account',
            `Hi ${name}, your verification OTP is ${otp}`
        ).catch((err) => console.error('Verification email failed:', err.message));
    } catch (err) {
        res.status(500).json({
            message: err.message,
            status: 'failure', // Fix #22: was incorrectly "success"
        });
    }
};

// ── Login ─────────────────────────────────────────────────────────────────────
// Helper: detect whether a stored password is an old AES hex string or a bcrypt hash.
// bcrypt hashes always start with "$2b$" or "$2a$"; AES output is a plain hex string.
const isBcryptHash = (str) => typeof str === 'string' && str.startsWith('$2');

const loginController = async (req, res) => {
    try {
        let { email, password } = req.body;

        const user = await UserModel.findOne({ email: (email || '').toLowerCase() });
        if (!user) {
            return res
                .status(404)
                .json({ status: 'failure', message: 'user not found with creds' });
        }

        let areEqual = false;

        if (isBcryptHash(user.password)) {
            // New bcrypt path
            areEqual = await bcrypt.compare(password, user.password);
        } else {
            // Legacy AES path — transparently migrate on successful login
            try {
                const decrypted = decrypt(user.password);
                areEqual = password === decrypted;
                if (areEqual) {
                    // Re-hash with bcrypt and save so this user is fully migrated
                    user.password = await bcrypt.hash(password, BCRYPT_ROUNDS);
                    await user.save();
                }
            } catch (_decryptErr) {
                // decrypt failed (wrong SECRET_KEY or corrupted) — treat as wrong password
                areEqual = false;
            }
        }

        if (!areEqual) {
            // Fix #8: removed `console.log("err", err)` — err was not in scope here
            return res
                .status(404)
                .json({ status: 'failure', message: 'email or password is incorrect' });
        }

        // Block login for unverified accounts (isEmailVerified is undefined for
        // pre-existing users, which is treated as truthy via the schema default).
        if (user.isEmailVerified === false) {
            return res.status(403).json({
                status: 'unverified',
                message: 'Please verify your email before logging in.',
                userId: user._id,
            });
        }

        // Fix #4: JWT now has expiry
        // Fix #7: use JWT_SECRET (dedicated) not SECRET_KEY
        const token = await promisifiedJWTSign({ id: user['_id'] }, JWT_SECRET, {
            expiresIn: '7d',
        });

        res.cookie('JWT', token, {
            maxAge: 7 * 24 * 60 * 60 * 1000,
            httpOnly: true,
            path: '/',
            sameSite: 'none',
            secure: true,
        });
        res.status(200).json({
            status: 'success',
            message: 'user logged In',
            token: token,
            user: { name: user.name, email: user.email, id: user._id, role: user.role },
        });
    } catch (err) {
        console.error(err);
        res.status(500).json({ status: 'failure', message: err.message });
    }
};

// ── Forgot Password ───────────────────────────────────────────────────────────
const forgetPasswordController = async (req, res) => {
    try {
        let { email } = req.body;
        const user = await UserModel.findOne({ email: (email || '').toLowerCase() });
        if (!user) {
            return res
                .status(404)
                .json({ status: 'failure', message: 'no user with this email id found' });
        }

        const otp = otpGenerator();
        user.token = otp;
        user.otpExpiry = Date.now() + 1000 * 60 * 5; // 5 min
        await user.save();

        // Fix #1: OTP is NO LONGER returned in the API response
        // It is only sent via email.
        res.status(200).json({
            message: 'OTP sent to your email',
            status: 'success',
            userId: user.id,
        });

        // Send email in background after responding
        sendEmailHelper(otp, HtmlTemplateString, user.name, user.email).catch((err) =>
            console.error('OTP email failed:', err.message)
        );
    } catch (err) {
        res.status(500).json({ message: err.message, status: 'failure' });
    }
};

// ── Reset Password ────────────────────────────────────────────────────────────
const resetPasswordController = async function (req, res) {
    try {
        const userId = req.params.userId;
        const { password, confirmPasword: _confirmPasword, otp } = req.body; // confirmPasword matches frontend typo; unused here but kept for API shape

        const user = await UserModel.findById(userId);
        if (!user) {
            return res
                .status(404)
                .json({ status: 'failure', message: 'no user with this email id found' });
        }

        if (!otp || user.token !== otp) {
            return res
                .status(404)
                .json({ status: 'failure', message: 'otp is not found or wrong' });
        }

        if (Date.now() >= user.otpExpiry) {
            return res
                .status(400)
                .json({ status: 'failure', message: 'OTP has expired, please request a new one' });
        }

        // Fix #2: hash the new password with bcrypt
        user.password = await bcrypt.hash(password, BCRYPT_ROUNDS);
        user.token = undefined;
        user.otpExpiry = undefined;
        await user.save();

        res.status(200).json({ status: 'success', message: 'your password is updated' });
    } catch (err) {
        res.status(500).json({ message: err.message, status: 'failure' });
    }
};

// ── Protect Route Middleware ──────────────────────────────────────────────────
const protectRouteMiddleWare = async function (req, res, next) {
    try {
        let jwttoken = req.cookies.JWT;
        const authHeader = req.headers['authorization'];
        if (!jwttoken && authHeader && authHeader.startsWith('Bearer ')) {
            jwttoken = authHeader.slice(7);
        }
        if (!jwttoken) {
            return res.status(401).json({ status: 'failure', message: 'jwt must be provided' });
        }
        // Fix #7: verify with JWT_SECRET
        const decryptedToken = await promisifiedJWTVerify(jwttoken, JWT_SECRET);
        if (decryptedToken) {
            req.userId = decryptedToken.id;
            next();
        }
    } catch (err) {
        res.status(401).json({ message: err.message, status: 'failure' });
    }
};

// ── isAdmin Middleware ────────────────────────────────────────────────────────
// Fix #14: removed all debug console.log statements
const isAdminMiddleWare = async function (req, res, next) {
    try {
        const user = await UserModel.findById(req.userId);
        if (user && user.role === 'admin') {
            next();
        } else {
            res.status(401).json({
                status: 'failure',
                message: 'You are not authorized to do this action',
            });
        }
    } catch (err) {
        res.status(500).json({ message: err.message, status: 'failure' });
    }
};

// ── isAuthorized Middleware ───────────────────────────────────────────────────
// Fix #14: removed all debug console.log statements
const isAuthorizedMiddleWare = function (allowedRoles) {
    return async function (req, res, next) {
        try {
            const user = await UserModel.findById(req.userId);
            if (user && allowedRoles.includes(user.role)) {
                next();
            } else {
                res.status(401).json({
                    status: 'failure',
                    message: 'You are not authorized to do this action',
                });
            }
        } catch (err) {
            res.status(500).json({ message: err.message, status: 'failure' });
        }
    };
};

// ── Verify Email ──────────────────────────────────────────────────────────────
const OTP_MAX_ATTEMPTS = 5;
const OTP_LOCK_DURATION_MS = 15 * 60 * 1000; // 15 minutes

const verifyEmailController = async (req, res) => {
    try {
        const { userId } = req.params;
        const { otp } = req.body;

        const user = await UserModel.findById(userId);
        if (!user) {
            return res.status(404).json({ status: 'failure', message: 'User not found' });
        }
        if (user.isEmailVerified) {
            return res.status(200).json({ status: 'success', message: 'Email already verified' });
        }

        // Check lockout
        if (user.otpLockedUntil && Date.now() < user.otpLockedUntil.getTime()) {
            const remaining = Math.ceil((user.otpLockedUntil.getTime() - Date.now()) / 60000);
            return res.status(429).json({
                status: 'failure',
                message: `Too many failed attempts. Try again in ${remaining} minute${remaining !== 1 ? 's' : ''}.`,
            });
        }

        if (!otp || user.token !== otp) {
            user.failedOtpAttempts = (user.failedOtpAttempts || 0) + 1;
            if (user.failedOtpAttempts >= OTP_MAX_ATTEMPTS) {
                user.otpLockedUntil = new Date(Date.now() + OTP_LOCK_DURATION_MS);
                user.token = undefined;
                user.otpExpiry = undefined;
            }
            await user.save();
            const attemptsLeft = OTP_MAX_ATTEMPTS - user.failedOtpAttempts;
            return res.status(400).json({
                status: 'failure',
                message:
                    user.failedOtpAttempts >= OTP_MAX_ATTEMPTS
                        ? 'Too many failed attempts. Your OTP has been invalidated. Please request a new one after 15 minutes.'
                        : `Invalid OTP. ${attemptsLeft > 0 ? `${attemptsLeft} attempt${attemptsLeft !== 1 ? 's' : ''} remaining.` : ''}`,
            });
        }

        if (Date.now() >= user.otpExpiry) {
            return res.status(400).json({
                status: 'failure',
                message: 'OTP has expired — please request a new OTP',
            });
        }

        // Success — reset all OTP tracking fields
        user.isEmailVerified = true;
        user.token = undefined;
        user.otpExpiry = undefined;
        user.failedOtpAttempts = 0;
        user.otpLockedUntil = undefined;
        await user.save();

        res.status(200).json({ status: 'success', message: 'Email verified — you can now log in' });
    } catch (err) {
        res.status(500).json({ status: 'failure', message: err.message });
    }
};

// ── Resend Verification OTP ───────────────────────────────────────────────────
const resendVerificationOtpController = async (req, res) => {
    try {
        const { userId } = req.params;
        const user = await UserModel.findById(userId);
        if (!user) {
            return res.status(404).json({ status: 'failure', message: 'User not found' });
        }
        if (user.isEmailVerified) {
            return res.status(400).json({ status: 'failure', message: 'Email already verified' });
        }

        // Block resend while the account is locked out
        if (user.otpLockedUntil && Date.now() < user.otpLockedUntil.getTime()) {
            const remaining = Math.ceil((user.otpLockedUntil.getTime() - Date.now()) / 60000);
            return res.status(429).json({
                status: 'failure',
                message: `Account is locked. Try again in ${remaining} minute${remaining !== 1 ? 's' : ''}.`,
            });
        }

        const otp = otpGenerator();
        // Reset lockout counters so the freshly issued OTP is usable
        user.token = otp;
        user.otpExpiry = Date.now() + 1000 * 60 * 10;
        user.failedOtpAttempts = 0;
        user.otpLockedUntil = undefined;
        await user.save();

        res.status(200).json({ status: 'success', message: 'New OTP sent to your email' });

        const html = `<p>Hi ${user.name}, your new JBE Commerce verification OTP is: <strong>${otp}</strong>. It expires in 10 minutes.</p>`;
        sendEmailHelper(
            null,
            html,
            user.name,
            user.email,
            'JBE Commerce — new verification OTP',
            `Your new verification OTP is ${otp}`
        ).catch((err) => console.error('Resend OTP email failed:', err.message));
    } catch (err) {
        res.status(500).json({ status: 'failure', message: err.message });
    }
};

// ── Update User Role (admin only) ─────────────────────────────────────────────
//
// Write-skew safety: we use an AdminCounterModel singleton document as a
// single conflict point. Instead of countDocuments (which can produce write
// skew under snapshot isolation), we use findOneAndUpdate with { count: {$gt:1} }
// on that singleton. Two concurrent demotions will both try to decrement; only
// one succeeds, so the "last admin" invariant is truly atomic.
const updateUserRoleController = async (req, res) => {
    try {
        const { userId } = req.params;
        const { role } = req.body;
        const allowedRoles = ['user', 'seller', 'admin'];
        if (!role || !allowedRoles.includes(role)) {
            return res.status(400).json({
                status: 'failure',
                message: `role must be one of: ${allowedRoles.join(', ')}`,
            });
        }

        // Prevent self-demotion
        if (req.userId && req.userId.toString() === userId && role !== 'admin') {
            return res.status(400).json({
                status: 'failure',
                message: 'You cannot demote your own admin account.',
            });
        }

        // Ensure the AdminCounter document exists (upsert on first call)
        await AdminCounterModel.findOneAndUpdate(
            { _id: 'admins' },
            { $setOnInsert: { count: await UserModel.countDocuments({ role: 'admin' }) } },
            { upsert: true }
        );

        const mongoose = require('mongoose');
        let session;
        let updatedUser;
        try {
            session = await mongoose.startSession();
            await session.withTransaction(async () => {
                const target = await UserModel.findById(userId).session(session);
                if (!target) {
                    const err = new Error('User not found');
                    err.statusCode = 404;
                    throw err;
                }

                const isDemotion = target.role === 'admin' && role !== 'admin';
                const isPromotion = target.role !== 'admin' && role === 'admin';

                if (isDemotion) {
                    // Atomically decrement only if count > 1 — this is the single conflict point
                    const counter = await AdminCounterModel.findOneAndUpdate(
                        { _id: 'admins', count: { $gt: 1 } },
                        { $inc: { count: -1 } },
                        { session, new: true }
                    );
                    if (!counter) {
                        const err = new Error(
                            'Cannot remove the last admin. Promote another user first.'
                        );
                        err.statusCode = 400;
                        throw err;
                    }
                } else if (isPromotion) {
                    await AdminCounterModel.findOneAndUpdate(
                        { _id: 'admins' },
                        { $inc: { count: 1 } },
                        { session }
                    );
                }

                const result = await UserModel.findByIdAndUpdate(
                    userId,
                    { role },
                    { new: true, runValidators: true, session }
                ).select('name email role');
                updatedUser = result;
            });
        } finally {
            if (session) await session.endSession();
        }

        res.status(200).json({ status: 'success', data: updatedUser });
    } catch (err) {
        const status = err.statusCode || 500;
        res.status(status).json({ status: 'failure', message: err.message });
    }
};

// ── Logout ────────────────────────────────────────────────────────────────────
const logoutController = function (req, res) {
    res.cookie('JWT', '', { maxAge: 0, httpOnly: true, path: '/', sameSite: 'none', secure: true });
    res.status(200).json({ status: 'success', message: 'logged out' });
};

module.exports = {
    signupController,
    loginController,
    forgetPasswordController,
    resetPasswordController,
    verifyEmailController,
    resendVerificationOtpController,
    updateUserRoleController,
    protectRouteMiddleWare,
    isAdminMiddleWare,
    isAuthorizedMiddleWare,
    logoutController,
};
