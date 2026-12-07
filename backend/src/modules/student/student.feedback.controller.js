/* CASIA student ratings, reviews & feedback.
 *
 * Everything here is shared between students: any signed-in student can read
 * every rating and review, but can only create, change or delete their own.
 * Targets are addressed by "target key": "s<business_id>" (store) or
 * "p<product_id>" (product), the same ids /api/student/catalog returns.
 */

const service = require("./student.service.js");

const REVIEW_TYPES = ["compliment", "suggestion", "complaint"];
const MIN_REVIEW = 10;
const MAX_REVIEW = 300;
const MAX_TAGS = 8;
const MAX_TAG_LENGTH = 30;
const REVIEW_LIMIT = 500; // newest reviews returned to the student pages

/* ---------- small helpers ---------- */

function fail(res, status, message) {
    return res.status(status).json({ success: false, message });
}

function serverError(res, label, error) {
    console.error(`${label}:`, error.message);
    return fail(res, 500, "Something went wrong. Please try again. If this keeps happening, ask the admin to apply database migration 005.");
}

// "s12" -> { type: "store", id: 12 }, "p7" -> { type: "product", id: 7 }
function parseTarget(key) {
    const m = typeof key === "string" ? key.match(/^([sp])(\d{1,9})$/) : null;
    if (!m || Number(m[2]) < 1) return null;
    return { type: m[1] === "s" ? "store" : "product", id: Number(m[2]) };
}

const targetKey = (row) => (row.business_id !== null && row.business_id !== undefined ? `s${row.business_id}` : `p${row.product_id}`);

// Only active stores / products (of active stores) can be rated or reviewed.
async function targetIsActive(target) {
    const result = target.type === "store"
        ? await service.query(
            `SELECT 1 FROM public.businesses WHERE business_id = $1 AND status = 'active'`,
            [target.id])
        : await service.query(
            `SELECT 1
             FROM public.products p
             JOIN public.businesses b ON b.business_id = p.business_id
             WHERE p.product_id = $1 AND p.status = 'active' AND b.status = 'active'`,
            [target.id]);
    return result.rowCount > 0;
}

// Students see each other's reviews: show "Maria S." rather than a full name.
function displayName(name) {
    const parts = String(name || "").trim().split(/\s+/).filter(Boolean);
    if (!parts.length) return "Student";
    if (parts.length === 1) return parts[0];
    return `${parts[0]} ${parts[parts.length - 1][0].toUpperCase()}.`;
}

function cleanTags(input) {
    if (!Array.isArray(input)) return [];
    const seen = new Set();
    for (const tag of input) {
        if (typeof tag !== "string") continue;
        const t = tag.trim().slice(0, MAX_TAG_LENGTH);
        if (t) seen.add(t);
        if (seen.size >= MAX_TAGS) break;
    }
    return [...seen];
}

function cleanText(input) {
    return typeof input === "string" ? input.replace(/\s+/g, " ").trim() : "";
}

function reviewError(text) {
    if (text.length < MIN_REVIEW) return `Please write at least ${MIN_REVIEW} characters.`;
    if (text.length > MAX_REVIEW) return `Reviews can be at most ${MAX_REVIEW} characters.`;
    return null;
}

/* ---------- read ---------- */

// GET /api/student/feedback
// -> { ratings: { key: { count, dist:[1..5 star counts] } },
//      mine:    { key: { n, tags, at } },
//      reviews: [ { id, targetId, type, text, author, mine, date, edited, helpful, voted } ] }
async function getFeedback(req, res) {
    const me = req.staffUser.user_id;
    try {
        const [summary, mine, reviews] = await Promise.all([
            service.query(
                `SELECT business_id, product_id, rating::int AS rating, COUNT(*)::int AS n
                 FROM public.student_ratings
                 GROUP BY business_id, product_id, rating`),
            service.query(
                `SELECT business_id, product_id, rating::int AS rating, tags, updated_at
                 FROM public.student_ratings
                 WHERE student_user_id = $1`, [me]),
            service.query(
                `SELECT rv.review_id, rv.business_id, rv.product_id, rv.review_type,
                        rv.review_text, rv.edited, rv.created_at, rv.student_user_id,
                        u.name AS author_name,
                        (SELECT COUNT(*) FROM public.review_helpful_votes h
                          WHERE h.review_id = rv.review_id)::int AS helpful,
                        EXISTS (SELECT 1 FROM public.review_helpful_votes h
                                 WHERE h.review_id = rv.review_id
                                   AND h.student_user_id = $1) AS voted
                 FROM public.student_reviews rv
                 JOIN public.users u ON u.user_id = rv.student_user_id
                 ORDER BY rv.created_at DESC
                 LIMIT ${REVIEW_LIMIT}`, [me])
        ]);

        const ratings = {};
        for (const row of summary.rows) {
            const key = targetKey(row);
            ratings[key] = ratings[key] || { count: 0, dist: [0, 0, 0, 0, 0] };
            ratings[key].dist[row.rating - 1] += row.n;
            ratings[key].count += row.n;
        }

        const myRatings = {};
        for (const row of mine.rows) {
            myRatings[targetKey(row)] = { n: row.rating, tags: row.tags || [], at: row.updated_at };
        }

        res.set("Cache-Control", "no-store");
        return res.json({
            success: true,
            ratings,
            mine: myRatings,
            reviews: reviews.rows.map((r) => ({
                id: String(r.review_id),
                targetId: targetKey(r),
                type: r.review_type,
                text: r.review_text,
                author: displayName(r.author_name),
                mine: r.student_user_id === me,
                date: r.created_at,
                edited: r.edited,
                helpful: r.helpful,
                voted: r.voted
            }))
        });
    } catch (error) {
        return serverError(res, "Student feedback load", error);
    }
}

/* ---------- star ratings ---------- */

// PUT /api/student/ratings  { targetId, rating: 1-5, tags?: [] }
async function saveRating(req, res) {
    const target = parseTarget((req.body || {}).targetId);
    const rating = Number((req.body || {}).rating);
    if (!target) return fail(res, 400, "Choose a store or product to rate.");
    if (!Number.isInteger(rating) || rating < 1 || rating > 5) return fail(res, 400, "Rating must be 1 to 5 stars.");

    try {
        if (!(await targetIsActive(target))) return fail(res, 404, "That store or product is not available.");
        const column = target.type === "store" ? "business_id" : "product_id";
        await service.query(
            `INSERT INTO public.student_ratings (student_user_id, ${column}, rating, tags)
             VALUES ($1, $2, $3, $4)
             ON CONFLICT (student_user_id, ${column}) WHERE ${column} IS NOT NULL
             DO UPDATE SET rating = EXCLUDED.rating, tags = EXCLUDED.tags, updated_at = NOW()`,
            [req.staffUser.user_id, target.id, rating, cleanTags((req.body || {}).tags)]);
        return res.json({ success: true, message: "Rating saved." });
    } catch (error) {
        return serverError(res, "Student rating save", error);
    }
}

// DELETE /api/student/ratings/:targetId
async function removeRating(req, res) {
    const target = parseTarget(req.params.targetId);
    if (!target) return fail(res, 400, "Unknown store or product.");
    try {
        const column = target.type === "store" ? "business_id" : "product_id";
        await service.query(
            `DELETE FROM public.student_ratings WHERE student_user_id = $1 AND ${column} = $2`,
            [req.staffUser.user_id, target.id]);
        return res.json({ success: true, message: "Rating removed." });
    } catch (error) {
        return serverError(res, "Student rating remove", error);
    }
}

/* ---------- reviews & feedback ---------- */

// POST /api/student/reviews  { targetId, type, text }
async function createReview(req, res) {
    const target = parseTarget((req.body || {}).targetId);
    const type = REVIEW_TYPES.includes((req.body || {}).type) ? (req.body || {}).type : null;
    const text = cleanText((req.body || {}).text);
    if (!target) return fail(res, 400, "Choose a store or product to review.");
    if (!type) return fail(res, 400, "Choose Compliment, Suggestion or Complaint.");
    const problem = reviewError(text);
    if (problem) return fail(res, 400, problem);

    try {
        if (!(await targetIsActive(target))) return fail(res, 404, "That store or product is not available.");
        const column = target.type === "store" ? "business_id" : "product_id";
        const inserted = await service.query(
            `INSERT INTO public.student_reviews (student_user_id, ${column}, review_type, review_text)
             VALUES ($1, $2, $3, $4)
             RETURNING review_id`,
            [req.staffUser.user_id, target.id, type, text]);
        return res.status(201).json({ success: true, message: "Review posted.", id: String(inserted.rows[0].review_id) });
    } catch (error) {
        return serverError(res, "Student review create", error);
    }
}

function reviewId(req) {
    return /^\d{1,15}$/.test(req.params.id) ? req.params.id : null;
}

// PATCH /api/student/reviews/:id  { text }   (author only)
async function updateReview(req, res) {
    const id = reviewId(req);
    const text = cleanText((req.body || {}).text);
    if (!id) return fail(res, 400, "Unknown review.");
    const problem = reviewError(text);
    if (problem) return fail(res, 400, problem);

    try {
        const result = await service.query(
            `UPDATE public.student_reviews
             SET review_text = $3, edited = TRUE, updated_at = NOW()
             WHERE review_id = $1 AND student_user_id = $2`,
            [id, req.staffUser.user_id, text]);
        if (!result.rowCount) return fail(res, 404, "Review not found, or it is not yours to edit.");
        return res.json({ success: true, message: "Review updated." });
    } catch (error) {
        return serverError(res, "Student review update", error);
    }
}

// DELETE /api/student/reviews/:id   (author only)
async function deleteReview(req, res) {
    const id = reviewId(req);
    if (!id) return fail(res, 400, "Unknown review.");
    try {
        const result = await service.query(
            `DELETE FROM public.student_reviews WHERE review_id = $1 AND student_user_id = $2`,
            [id, req.staffUser.user_id]);
        if (!result.rowCount) return fail(res, 404, "Review not found, or it is not yours to delete.");
        return res.json({ success: true, message: "Review deleted." });
    } catch (error) {
        return serverError(res, "Student review delete", error);
    }
}

// POST /api/student/reviews/:id/helpful   toggles this student's vote
async function toggleHelpful(req, res) {
    const id = reviewId(req);
    if (!id) return fail(res, 400, "Unknown review.");
    const me = req.staffUser.user_id;

    try {
        const review = await service.query(
            `SELECT student_user_id FROM public.student_reviews WHERE review_id = $1`, [id]);
        if (!review.rowCount) return fail(res, 404, "Review not found.");
        if (review.rows[0].student_user_id === me) return fail(res, 403, "You cannot vote on your own review.");

        const removed = await service.query(
            `DELETE FROM public.review_helpful_votes WHERE review_id = $1 AND student_user_id = $2`,
            [id, me]);
        let voted = false;
        if (!removed.rowCount) {
            await service.query(
                `INSERT INTO public.review_helpful_votes (review_id, student_user_id)
                 VALUES ($1, $2) ON CONFLICT DO NOTHING`, [id, me]);
            voted = true;
        }
        const count = await service.query(
            `SELECT COUNT(*)::int AS n FROM public.review_helpful_votes WHERE review_id = $1`, [id]);
        return res.json({ success: true, voted, helpful: count.rows[0].n });
    } catch (error) {
        return serverError(res, "Student helpful vote", error);
    }
}

module.exports = {
    getFeedback, saveRating, removeRating,
    createReview, updateReview, deleteReview, toggleHelpful,
    // exported for tests
    parseTarget, displayName, cleanTags
};