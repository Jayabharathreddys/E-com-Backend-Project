/**
 * AdminCounterModel — singleton document that tracks the number of admin users.
 *
 * Using a single document as the conflict point prevents write skew in the
 * "cannot remove the last admin" guard: concurrent demotions must both
 * decrement this counter via findOneAndUpdate({ count: { $gt: 1 } }),
 * and only one of them can succeed, making the invariant truly atomic.
 *
 * Document shape: { _id: 'admins', count: <number> }
 *
 * Seed with:  AdminCounterModel.findOneAndUpdate(
 *               { _id: 'admins' },
 *               { $set: { count: <initial admin count> } },
 *               { upsert: true, new: true }
 *             )
 */
const mongoose = require('mongoose');

const adminCounterSchema = new mongoose.Schema(
    {
        _id: { type: String }, // fixed value: 'admins'
        count: { type: Number, required: true, min: 0 },
    },
    { _id: false, versionKey: false }
);

const AdminCounterModel = mongoose.model('AdminCounter', adminCounterSchema);
module.exports = AdminCounterModel;
