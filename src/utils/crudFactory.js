const createFactory = (ElementModel) => {
    return async function (req, res) {
        try {
            const elementDetails = req.body;
            const element = await ElementModel.create(elementDetails);

            // Fix #15: 201 Created (was incorrectly 200)
            res.status(201).json({
                status: 'success',
                message: 'added the element',
                data: element,
            });
        } catch (err) {
            res.status(500).json({ status: 'failure', message: err.message });
        }
    };
};

const getAllFactory = (ElementModel) => {
    return async function (req, res) {
        try {
            // Fix #14: removed debug console.log("I am inside get method")
            const elementDataStore = await ElementModel.find();
            if (elementDataStore.length === 0) {
                throw new Error('No elements are present');
            }
            res.status(200).json({ status: 'success', data: elementDataStore });
        } catch (err) {
            res.status(404).json({ status: 'failure', message: err.message });
        }
    };
};

const getByIdFactory = (ElementModel) => {
    return async function (req, res) {
        try {
            const { elementId } = req.params;
            const elementDetails = await ElementModel.findById(elementId);

            // Fix #9: findById returns null when not found, never the string "no element found"
            if (!elementDetails) {
                return res.status(404).json({
                    status: 'failure',
                    message: `element with id ${elementId} not found`,
                });
            }

            res.status(200).json({ status: 'success', data: elementDetails });
        } catch (err) {
            res.status(404).json({ status: 'failure', message: err.message });
        }
    };
};

const deleteByIdFactory = (ElementModel) => {
    return async function (req, res) {
        const { elementId } = req.params;
        try {
            const element = await ElementModel.findByIdAndDelete(elementId);
            if (!element) {
                return res
                    .status(404)
                    .json({ status: 'failure', message: `element with id ${elementId} not found` });
            }
            res.status(200).json({ status: 'success', data: element });
        } catch (err) {
            res.status(500).json({ status: 'failure', message: err.message });
        }
    };
};

module.exports = { createFactory, getAllFactory, getByIdFactory, deleteByIdFactory };
