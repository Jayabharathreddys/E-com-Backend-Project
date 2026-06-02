/**
 * dynamicMailSender — uses the SendGrid HTTP API (POST /v3/mail/send) rather
 * than SMTP so it works on Render's free tier, which blocks outbound port 465.
 * Port 443 (HTTPS) is always open on Render.
 *
 * Required env vars:
 *   SENDGRID_API_KEY  — starts with "SG."
 *   SENDER_EMAIL      — must be verified in SendGrid sender authentication
 */
const axios = require('axios');
const dotenv = require('dotenv');
dotenv.config();

const SENDGRID_API = 'https://api.sendgrid.com/v3/mail/send';

async function emailSender(to, subject, html, text) {
    const apiKey = process.env.SENDGRID_API_KEY;
    const from = process.env.SENDER_EMAIL;

    if (!apiKey || !from) {
        console.warn('[email] SENDGRID_API_KEY or SENDER_EMAIL not set — skipping email');
        return;
    }

    await axios.post(
        SENDGRID_API,
        {
            personalizations: [{ to: [{ email: to }] }],
            from: { email: from },
            subject,
            content: [
                { type: 'text/plain', value: text || subject },
                { type: 'text/html', value: html },
            ],
        },
        {
            headers: {
                Authorization: `Bearer ${apiKey}`,
                'Content-Type': 'application/json',
            },
            timeout: 10_000,
        }
    );
}

/**
 * sendEmailHelper — dual-purpose helper used by both OTP and order confirmation.
 *
 * When otp is non-null:  replaces #{USER_NAME} and #{OTP} placeholders (OTP flow).
 * When otp is null:      htmlTemplate is already fully rendered (order flow passes
 *                         pre-rendered HTML).
 * customSubject / customText override the defaults when provided.
 */
async function sendEmailHelper(otp, htmlTemplate, userName, to, customSubject, customText) {
    let finalHtml = htmlTemplate;
    let subject = customSubject || 'RESET PASSWORD Verification OTP';
    let text = customText;

    if (otp !== null && otp !== undefined) {
        finalHtml = htmlTemplate.replace('#{USER_NAME}', userName).replace('#{OTP}', otp);
        text = text || `Hi ${userName}, your OTP to reset your password is ${otp}`;
    }

    await emailSender(to, subject, finalHtml, text || '');
}

module.exports = sendEmailHelper;
