const express = require('express');
const ProductRouter = express.Router();
const {
    createProductHandler,
    getProductById,
    deleteProductById,
    updateProductHandler,
} = require('../controllers/ProductController');
const { checkInput } = require('../controllers/middleWares');
const ProductModel = require('../models/ProductModel');
const { protectRouteMiddleWare, isAuthorizedMiddleWare } = require('../controllers/AuthController');

const getProductCategories = (req, res) => {
    res.status(200).json({
        data: ['electronics', 'jewelery', "men's clothing", "women's clothing"],
    });
};

async function getAllProductHandler(req, res) {
    try {
        let queryResPromise = ProductModel.find();

        const { sort: sortQuery, select: selectQuery } = req.query;

        if (sortQuery) {
            const parts = sortQuery.split(' ');
            const sortParam = parts[0];
            const order = parts[1];
            queryResPromise =
                order === 'asc'
                    ? queryResPromise.sort(sortParam)
                    : queryResPromise.sort(`-${sortParam}`);
        }

        // Fix #10: was assigning to undeclared `queryPromise` and then awaiting
        // the original `queryResPromise`, discarding the select result.
        if (selectQuery) {
            queryResPromise = queryResPromise.select(selectQuery);
        }

        const result = await queryResPromise;
        res.status(200).json({ message: result, status: 'success' });
    } catch (err) {
        res.status(500).json({ message: err.message, status: 'failure' });
    }
}

ProductRouter.post(
    '/',
    checkInput,
    protectRouteMiddleWare,
    isAuthorizedMiddleWare(['admin', 'seller']),
    createProductHandler
);

ProductRouter.get('/', getAllProductHandler);
ProductRouter.get('/categories', getProductCategories);
ProductRouter.get('/:elementId', getProductById);

// Fix #21: PATCH route was missing
ProductRouter.patch(
    '/:elementId',
    protectRouteMiddleWare,
    isAuthorizedMiddleWare(['admin', 'seller']),
    updateProductHandler
);

// Fix #6: protectRouteMiddleWare must precede isAuthorizedMiddleWare
ProductRouter.delete(
    '/:elementId',
    protectRouteMiddleWare,
    isAuthorizedMiddleWare(['admin', 'seller']),
    deleteProductById
);

module.exports = ProductRouter;
