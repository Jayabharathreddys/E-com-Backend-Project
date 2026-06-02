const express = require('express');
const UserRouter = express.Router();
const {
    getAllUserHandler,
    createuserHandler,
    getUserById,
    deleteUserById,
} = require('../controllers/UserController');
// const { checkInput } = require("../controllers/middleWares");
const {
    protectRouteMiddleWare,
    isAdminMiddleWare,
    updateUserRoleController,
} = require('../controllers/AuthController');
/***********routes**************/
/**********users*****/
UserRouter.use(protectRouteMiddleWare);

UserRouter.get('/', isAdminMiddleWare, getAllUserHandler);

// chaining
UserRouter.post('/', isAdminMiddleWare, createuserHandler);
UserRouter.get('/:userId', getUserById);
UserRouter.delete('/:userId', isAdminMiddleWare, deleteUserById);
UserRouter.patch('/:userId/role', isAdminMiddleWare, updateUserRoleController);

module.exports = UserRouter;
