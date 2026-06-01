const mongoose = require('mongoose');

const reviewSchemaRules = {
    review: {
        type: String,
        required: true,
    },
    rating: {
        type: Number,
        min: 1,
        max: 5,
        required: true,
    },
    // Fix #12: was [mongoose.Schema.ObjectId] (array type) — a review belongs
    // to exactly ONE user and ONE product, so use a single ObjectId ref.
    user: {
        type: mongoose.Schema.ObjectId,
        required: true,
        ref: 'UserModel',
    },
    product: {
        type: mongoose.Schema.ObjectId,
        required: true,
        ref: 'ProductModel',
    },
};

// Fix #11: timestamps:true replaces the buggy `default: Date.now()` that was
// evaluated once at module load time (giving all docs the same timestamp).
const reviewSchema = new mongoose.Schema(reviewSchemaRules, { timestamps: true });

const reviewModel = mongoose.model('ReviewModel', reviewSchema);
module.exports = reviewModel;
