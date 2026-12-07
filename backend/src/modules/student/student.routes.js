const express = require("express");
const router = express.Router();
const controller = require("./student.controller.js");
const feedback = require("./student.feedback.controller.js");
const { requireAuth, requireRole } = require("../../middleware/auth.middleware");

// Every route here is Student-only.
router.use(requireRole("student"));

router.get("/catalog", controller.handleGetCatalog1);

// Ratings, reviews & feedback: shared between all students.
router.get("/feedback", feedback.getFeedback);
router.put("/ratings", feedback.saveRating);
router.delete("/ratings/:targetId", feedback.removeRating);
router.post("/reviews", feedback.createReview);
router.patch("/reviews/:id", feedback.updateReview);
router.delete("/reviews/:id", feedback.deleteReview);
router.post("/reviews/:id/helpful", feedback.toggleHelpful);

module.exports = router;