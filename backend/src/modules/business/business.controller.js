/* CASIA business profile: the opening hours and description students see. */
const { db } = require("../../config/database");

const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;
const MAX_DESCRIPTION = 300;

function ownerBusinessId(req, res) {
    const id = Number(req.staffUser?.business_id);
    if (!Number.isSafeInteger(id) || id < 1) {
        res.status(403).json({ success: false, message: "Your owner account is not linked to a business." });
        return null;
    }
    return id;
}

const PROFILE_SQL = `
    SELECT business_name, address, contact,
           to_char(open_time, 'HH24:MI') AS open_time,
           to_char(close_time, 'HH24:MI') AS close_time,
           COALESCE(description, '') AS description
    FROM public.businesses
    WHERE business_id = $1`;

// GET /api/business/profile
async function getProfile(req, res) {
    const businessId = ownerBusinessId(req, res);
    if (!businessId) return;
    try {
        const result = await db.query(PROFILE_SQL, [businessId]);
        if (!result.rowCount) return res.status(404).json({ success: false, message: "Business not found." });
        res.set("Cache-Control", "no-store");
        return res.json({ success: true, profile: result.rows[0] });
    } catch (error) {
        console.error("Business profile load:", error.message);
        return res.status(500).json({ success: false, message: "Unable to load the store profile. Apply database migration 005 and refresh." });
    }
}

// PUT /api/business/profile  { open_time: "HH:MM"|"", close_time: "HH:MM"|"", description }
// Leave both times empty to show "Hours not listed" to students.
async function updateProfile(req, res) {
    const businessId = ownerBusinessId(req, res);
    if (!businessId) return;

    const body = req.body;
    if (!body || typeof body !== "object" || !("open_time" in body) || !("close_time" in body)) {
        return res.status(400).json({ success: false, message: "Send both open_time and close_time (empty to clear them)." });
    }
    const open = typeof body.open_time === "string" ? body.open_time.trim() : "";
    const close = typeof body.close_time === "string" ? body.close_time.trim() : "";
    const description = typeof body.description === "string" ? body.description.trim() : "";

    if ((open && !TIME_RE.test(open)) || (close && !TIME_RE.test(close))) {
        return res.status(400).json({ success: false, message: "Enter opening and closing times as HH:MM (for example 08:00 and 17:30)." });
    }
    if (Boolean(open) !== Boolean(close)) {
        return res.status(400).json({ success: false, message: "Set both an opening time and a closing time, or leave both empty." });
    }
    if (open && open === close) {
        return res.status(400).json({ success: false, message: "Opening and closing time cannot be the same. For a store open all day, use 00:00 to 23:59." });
    }
    if (description.length > MAX_DESCRIPTION) {
        return res.status(400).json({ success: false, message: `The description can be at most ${MAX_DESCRIPTION} characters.` });
    }

    try {
        await db.query(
            `UPDATE public.businesses
             SET open_time = NULLIF($2, '')::time,
                 close_time = NULLIF($3, '')::time,
                 description = NULLIF($4, '')
             WHERE business_id = $1`,
            [businessId, open, close, description]);
        const result = await db.query(PROFILE_SQL, [businessId]);
        return res.json({ success: true, message: "Store profile saved. Students can see the change now.", profile: result.rows[0] });
    } catch (error) {
        console.error("Business profile save:", error.message);
        return res.status(500).json({ success: false, message: "Unable to save the store profile. Apply database migration 005 and try again." });
    }
}

module.exports = { getProfile, updateProfile };