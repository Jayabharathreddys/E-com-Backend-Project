const express = require('express');
const ReviewRouter = express.Router();
const ReviewModel = require('../models/ReviewModel');
const { protectRouteMiddleWare, isAdminMiddleWare } = require('../controllers/AuthController');
const ProductModel = require('../models/ProductModel');

const createReviewController = async (req, res) => {
    try {
        const { review, rating } = req.body;
        const { productId } = req.params;
        const userId = req.userId;

        // Input validation
        if (!review || !rating) {
            return res
                .status(400)
                .json({ status: 'failure', message: 'review and rating are required' });
        }
        if (rating < 1 || rating > 5) {
            return res
                .status(400)
                .json({ status: 'failure', message: 'rating must be between 1 and 5' });
        }

        const reviewObject = await ReviewModel.create({
            review,
            rating,
            product: productId,
            user: userId,
        });

        const productObject = await ProductModel.findById(productId);
        if (!productObject) {
            return res.status(404).json({ status: 'failure', message: 'product not found' });
        }

        // Recalculate running average
        if (Number(productObject.averageRating)) {
            const sum = productObject.averageRating * productObject.reviews.length;
            productObject.averageRating =
                (sum + reviewObject.rating) / (productObject.reviews.length + 1);
        } else {
            productObject.averageRating = reviewObject.rating;
        }

        productObject.reviews.push(reviewObject._id);
        await productObject.save();

        res.status(201).json({
            status: 'success',
            data: reviewObject,
        });
    } catch (err) {
        res.status(500).json({ status: 'failure', message: err.message });
    }
};

const getAllReviewForAProductController = async (req, res) => {
    try {
        const { productId } = req.params;
        const page = Math.max(1, parseInt(req.query.page) || 1);
        const limit = Math.min(50, Math.max(1, parseInt(req.query.limit) || 10));
        const skip = (page - 1) * limit;

        const [reviews, total] = await Promise.all([
            ReviewModel.find({ product: productId })
                .populate('user', 'name') // include reviewer name
                .sort({ createdAt: -1 }) // newest first
                .skip(skip)
                .limit(limit),
            ReviewModel.countDocuments({ product: productId }),
        ]);

        res.status(200).json({
            status: 'success',
            total,
            page,
            totalPages: Math.ceil(total / limit),
            data: reviews,
        });
    } catch (err) {
        res.status(500).json({ status: 'failure', message: err.message });
    }
};

ReviewRouter.post('/:productId', protectRouteMiddleWare, createReviewController);
ReviewRouter.get('/:productId', getAllReviewForAProductController);

// Admin: get ALL reviews (no product filter) + delete a single review
ReviewRouter.get('/', protectRouteMiddleWare, isAdminMiddleWare, async (req, res) => {
    try {
        const page = Math.max(1, parseInt(req.query.page) || 1);
        const limit = Math.min(50, Math.max(1, parseInt(req.query.limit) || 20));
        const skip = (page - 1) * limit;
        const [reviews, total] = await Promise.all([
            ReviewModel.find()
                .populate('user', 'name email')
                .populate('product', 'name')
                .sort({ createdAt: -1 })
                .skip(skip)
                .limit(limit),
            ReviewModel.countDocuments(),
        ]);
        res.status(200).json({
            status: 'success',
            total,
            page,
            totalPages: Math.ceil(total / limit),
            data: reviews,
        });
    } catch (err) {
        res.status(500).json({ status: 'failure', message: err.message });
    }
});

ReviewRouter.delete('/:reviewId', protectRouteMiddleWare, isAdminMiddleWare, async (req, res) => {
    const mongoose = require('mongoose');
    let session;
    try {
        session = await mongoose.startSession(); // inside try so startSession failures are caught
        let deleted = false;
        await session.withTransaction(async () => {
            const review = await ReviewModel.findByIdAndDelete(req.params.reviewId, { session });
            if (!review) return; // will be handled after transaction

            deleted = true;

            // Keep ProductModel.reviews[] and averageRating consistent — atomic with the delete
            const product = await ProductModel.findById(review.product).session(session);
            if (product) {
                product.reviews = product.reviews.filter(
                    (id) => id.toString() !== review._id.toString()
                );
                if (product.reviews.length === 0) {
                    product.averageRating = 0;
                } else {
                    const remaining = await ReviewModel.find({ product: review.product }, null, {
                        session,
                    });
                    const sum = remaining.reduce((acc, r) => acc + r.rating, 0);
                    product.averageRating = sum / remaining.length;
                }
                await product.save({ session });
            }
        });

        if (!deleted) {
            return res.status(404).json({ status: 'failure', message: 'Review not found' });
        }
        res.status(200).json({ status: 'success', message: 'Review deleted' });
    } catch (err) {
        res.status(500).json({ status: 'failure', message: err.message });
    } finally {
        if (session) await session.endSession();
    }
});

module.exports = ReviewRouter;
