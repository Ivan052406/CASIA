const express = require("express");
const router = express.Router();
const controller = require("./business.controller");
const { requireRole } = require("../../middleware/auth.middleware");

// Business Owners (admin role) only; staff cashiers cannot change the store profile.
router.use(requireRole("admin"));
router.get("/profile", controller.getProfile);
router.put("/profile", controller.updateProfile);

module.exports = router;