/******all the required imports are in the same file***/
const express = require('express');
const UserModel = require('../models/UserModel');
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
        const newUser = await UserModel.create({
            name,
            email,
            password: hashedPassword,
            role: userObject.role || 'user',
        });

        res.status(201).json({
            message: 'user created successfully',
            user: { _id: newUser._id, name: newUser.name, email: newUser.email },
            status: 'success',
        });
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
            user: { name: user.name, email: user.email, id: user._id },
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
    protectRouteMiddleWare,
    isAdminMiddleWare,
    isAuthorizedMiddleWare,
    logoutController,
};
