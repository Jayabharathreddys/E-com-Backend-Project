/******all the required imports are in the same file***/
const express = require('express');
const UserModel = require("../models/UserModel");
const jwt = require("jsonwebtoken");
const promisify = require("util").promisify;
const promisifiedJWTSign = promisify(jwt.sign);
const promisifiedJWTVerify = promisify(jwt.verify);
const otpGenerator = require("../utils/generateOtp");
const { encrypt, decrypt } = require('../utils/encryptionUtil');
const xss = require('xss');
const { SECRET_KEY } = process.env;
// never -> sync in your server 
const fs = require("fs");
const path = require("path");
const sendEmailHelper = require('../utils/dynamicMailSender');

const app = express();
app.use(express.json()); // to read data from request body


const pathToOtpHTML = path.join(__dirname, "../", "templates", "otp.html");
const HtmlTemplateString = fs.readFileSync(pathToOtpHTML, "utf-8");

const signupController = async(req, res) => {
    try {
        // add it to the db
        const userObject = req.body;

        // validate passwords match
        if (!userObject.password || !userObject.confirmPassword) {
            return res.status(400).json({ status: "failure", message: "password and confirmPassword are required" });
        }
        if (userObject.password !== userObject.confirmPassword) {
            return res.status(400).json({ status: "failure", message: "passwords do not match" });
        }

        const encryptPwd = encrypt(userObject.password);
        const encryptConfirmPwd = encrypt(userObject.confirmPassword);

        //   data -> req.body
        let newUser = await UserModel.create({...userObject, password: encryptPwd, confirmPassword: encryptConfirmPwd});

        // send a response 
        res.status(201).json({
            "message": "user created successfully",
            user: newUser,
            status: "success"
        })
    } catch (err) {
        console.log(err);
        res.status(500).json({
            message: err.message,
            status: "success"
        })
    }
}
const loginController = async(req, res) => {
    try {

        /***
         * 1. enable login -> tell the client that user is logged In
         *      a. email and password 
         **/

        let { email, password } = req.body;

        // const encryptPwd = encrypt(password);
        // const decryptPwd = decrypt(encryptPwd);

        let user = await UserModel.findOne({ email });
        if (user) {
            // let areEqual = password == user.password;
            let areEqual = password == decrypt(user.password);
            if (areEqual) {
                // user is authenticated
                /* 2. Sending the token -> people remember them
                       * */
                // payload : id of that user 
                let token = await promisifiedJWTSign({ id: user["_id"] }, SECRET_KEY);
                console.log("sendning token");
                res.cookie("JWT", token, { maxAge: 90000000, httpOnly: true, path: "/", sameSite: "none", secure: true });
                res.status(200).json({
                    status: "success",
                    message: "user logged In",
                    token: token,
                    user: { name: user.name, email: user.email, id: user._id }
                })
            } else {
                console.log("err", err)
                res.status(404).json({
                    status: "failure",
                    message: "email or password is incorrect"
                })
            }

        } else {
            res.status(404).json({
                status: "failure",
                message:
                    "user not found with creds"
            })
        }

    } catch (err) {
        console.error(err);
        res.status(500).json({
            status: "failure",
            message: err.message
        })
    }
}
const forgetPasswordController = async (req, res) => {
    try {
        // -> send his email 
        let { email } = req.body;
        //  check for the email -> exist or not
        let user = await UserModel.findOne({ email: email })
        if (user) {
            const otp = otpGenerator();

            // Save OTP to DB first
            user.token = otp;
            user.otpExpiry = Date.now() + 1000 * 60 * 5; // 5 min expiry
            await user.save();

            // Respond immediately — do NOT await email (SendGrid can be slow/fail)
            res.status(200).json({
                message: "OTP sent to your email",
                status: "success",
                otp: otp,       // returned for dev/test; remove in production
                userId: user.id
            });

            // Send email in background after responding
            sendEmailHelper(otp, HtmlTemplateString, user.name, user.email)
                .catch(err => console.error("OTP email failed:", err.message));
        } else {
            //  if not -> return -> no user found
            res.status(404).json({
                status: "failure",
                message: "no user with this email id found"
            })
        }

    } catch (err) {
        res.status(500).json({
            message: err.message,
            status: "failure"
        })
    }
}
const resetPasswordController = async function (req, res) {
    //  -> otp 
    //  newPassword and newConfirmPassword 
    // -> params -> id 
    try {
        const userId = req.params.userId;
        const { password, confirmPasword, otp } = req.body;
        /****
         * 1. search user using id
         * 
         *      a.  not found -> invalid otp or session  
         *      b. it's found 
         *                  -> get the token  is matching&&check it's expiry>currentTime 
         *                          -> update the user's password
         *                              
         * **/

        const user = await UserModel.findById(userId);
        if (user) {
            if (otp && user.token == otp) {
                let currentTime = Date.now();
                if (currentTime < user.otpExpiry) {
                    // FIX: encrypt before saving — login uses decrypt() to compare
                    user.password        = encrypt(password);
                    user.confirmPassword = encrypt(confirmPasword || password);
                    user.token    = undefined;
                    user.otpExpiry = undefined;
                    await user.save();
                    res.status(200).json({
                        "status": "success",
                        message: "your password is updated"
                    })
                }
            } else {
                res.status(404).json({
                    status: "failure",
                    message: "otp is not found or wrong"
                })
            }

        } else {
            res.status(404).json({
                status: "failure",
                message: "no user with this email id found"
            })
        }
    } catch (err) {
        res.status(500).json({
            message: err.message,
            status: "failure"
        })
    }


}

/*****************middleware**********************/

const protectRouteMiddleWare = async function (req, res, next) {
    try {
        // Accept token from cookie OR Authorization: Bearer <token> header
        let jwttoken = req.cookies.JWT;
        const authHeader = req.headers['authorization'];
        if (!jwttoken && authHeader && authHeader.startsWith('Bearer ')) {
            jwttoken = authHeader.slice(7);
        }
        if (!jwttoken) {
            return res.status(401).json({ status: "failure", message: "jwt must be provided" });
        }
        let decryptedToken = await promisifiedJWTVerify(jwttoken, SECRET_KEY);
        if (decryptedToken) {
            req.userId = decryptedToken.id;
            next();
        }
    } catch (err) {
        res.status(401).json({ message: err.message, status: "failure" });
    }
}
const isAdminMiddleWare = async function (req, res, next) {
    // has to check whether the role of user is admin or not 
    try {
        let id = req.userId;
        console.log(id);
        let user = await UserModel.findById(id);
        console.log(user);
        if (user.role == "admin") {
            console.log("authorized admin");

            next();
        } else {
            console.log("returning back ")
            res.status(401).json({
                status: "failure",
                "message": "You are not authorized to do this action "
            })
        }

    } catch (err) {
        res.status(500).json({
            message: err.message,
            status: "failure"
        })

    }

}

const isAuthorizedMiddleWare = function (allowedRoles) {
    return async function (req, res, next) {
        try {
            let id = req.userId;
            let user = await UserModel.findById(id);
            let isAuthorized = allowedRoles.includes(user.role);
            if (isAuthorized) {
                console.log("authorized user");
                next();
            } else {
                console.log("returning back ")
                res.status(401).json({
                    status: "failure",
                    "message": "You are not authorized to do this action "
                })
            }

        } catch (err) {
            res.status(500).json({
                message: err.message,
                status: "failure"
            })

        }
    }
}


const logoutController = function (req, res) {
    res.cookie('JWT', '', { maxAge: 0, httpOnly: true, path: '/', sameSite: 'none', secure: true });
    res.status(200).json({ status: 'success', message: 'logged out' });
};

module.exports = {
    signupController,
    loginController,
    forgetPasswordController,
    resetPasswordController,
    protectRouteMiddleWare,
    isAdminMiddleWare,
    isAuthorizedMiddleWare,
    logoutController
};
