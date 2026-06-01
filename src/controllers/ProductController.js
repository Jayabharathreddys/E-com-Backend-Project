const ProductModel = require('../models/ProductModel');
const {
    createFactory,
    getAllFactory,
    getByIdFactory,
    deleteByIdFactory,
} = require('../utils/crudFactory');
const xss = require('xss');

const createProductHandler = createFactory(ProductModel);
const getAllProductHandler = getAllFactory(ProductModel);
const getProductById = getByIdFactory(ProductModel);
const deleteProductById = deleteByIdFactory(ProductModel);

// Fix #21: PATCH handler was missing entirely
const updateProductHandler = async (req, res) => {
    try {
        const { elementId } = req.params;
        const updates = req.body;

        // Sanitize string fields against XSS (Fix #19)
        if (updates.name) updates.name = xss(updates.name);
        if (updates.description) updates.description = xss(updates.description);

        const updated = await ProductModel.findByIdAndUpdate(elementId, updates, {
            new: true,
            runValidators: true,
        });
        if (!updated) {
            return res
                .status(404)
                .json({ status: 'failure', message: `product ${elementId} not found` });
        }
        res.status(200).json({ status: 'success', data: updated });
    } catch (err) {
        res.status(500).json({ status: 'failure', message: err.message });
    }
};

module.exports = {
    createProductHandler,
    getAllProductHandler,
    getProductById,
    deleteProductById,
    updateProductHandler,
};
