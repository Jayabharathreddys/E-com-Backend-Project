const mongoose = require('mongoose');

const userSchemaRules = {
    name: {
        type: String,
        required: true,
    },
    email: {
        type: String,
        required: true,
        unique: true,
    },
    password: {
        type: String,
        required: true,
        minlength: 8,
    },
    // Fix #16: confirmPassword must NOT be stored in the database.
    // It is a client-side validation field only. Removed from schema.

    // Fix #11: Date.now() was called once at module load time (all docs got
    // the same timestamp). Using { timestamps: true } instead — Mongoose
    // automatically adds createdAt and updatedAt, called per-document.
    token: {
        type: String,
    },
    otpExpiry: {
        type: Date,
    },
    role: {
        type: String,
        default: 'user',
    },
    bookings: {
        type: [mongoose.Schema.ObjectId],
        ref: 'BookingModel',
    },
};

// timestamps: true adds createdAt and updatedAt automatically (Fix #11)
const userSchema = new mongoose.Schema(userSchemaRules, { timestamps: true });

const UserModel = mongoose.model('UserModel', userSchema);
module.exports = UserModel;
