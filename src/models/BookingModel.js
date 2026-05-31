const mongoose = require("mongoose");

const bookingSchemaRules = {
    priceAtThatTime: {
        type: Number,
        required: true,
    },
    status: {
        type: String,
        required: true,
        default: "pending",
        enum: ["pending", "failed", "success", "confirmed"],
    },
    // Fix #12: was [mongoose.Schema.ObjectId] (array type) — a booking belongs
    // to exactly ONE user and ONE product, so use a single ObjectId ref.
    user: {
        type: mongoose.Schema.ObjectId,
        required: true,
        ref: "UserModel",
    },
    product: {
        type: mongoose.Schema.ObjectId,
        required: true,
        ref: "ProductModel",
    },
    orderId: {
        type: String,
    },
    payment_order_id: {
        type: String,
    },
    payment_id: {
        type: String,
    },
    quantity: {
        type: Number,
        default: 1,
    },
};

// Fix #11: timestamps:true adds createdAt/updatedAt per-document (replaces
// the buggy `default: Date.now()` that evaluated once at module load time).
const bookingSchema = new mongoose.Schema(bookingSchemaRules, { timestamps: true });

const BookingModel = mongoose.model("BookingModel", bookingSchema);
module.exports = BookingModel;
