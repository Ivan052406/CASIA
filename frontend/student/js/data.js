const DB = (() => {
    const KEYS = {
        stores: 'casiaStores', products: 'casiaProducts', feedback: 'casiaFeedback',
        favs: 'casiaFavs', watch: 'casiaWatch',
        recent: 'casiaRecentSearches', viewed: 'casiaViewed',
        seen: 'casiaAvailSeen'
    };

    /* ---------- storage ---------- */
    const read = (key, fallback) => {
        try { const v = JSON.parse(localStorage.getItem(key)); return v === null || v === undefined ? fallback : v; }
        catch { return fallback; }
    };
    const write = (key, value) => { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* storage full or blocked */ } };

    /* ---------- tidy up whatever the store accounts saved ---------- */
    const pick = (obj, names) => { for (const n of names) if (obj[n] !== undefined && obj[n] !== null && obj[n] !== '') return obj[n]; return undefined; };

    // "8", 8, "08:30", "8:30 AM", "5 PM"  ->  8, 8, 8.5, 8.5, 17   (undefined when it can't be read)
    function hourOf(v) {
        if (typeof v === 'number' && Number.isFinite(v)) return v;
        if (typeof v !== 'string') return undefined;
        const m = v.trim().match(/^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/i);
        if (!m) return undefined;
        let h = Number(m[1]); const mins = Number(m[2] || 0), ap = (m[3] || '').toLowerCase();
        if (ap === 'pm' && h < 12) h += 12;
        if (ap === 'am' && h === 12) h = 0;
        return h + mins / 60;
    }

    function normStore(r) {
        if (!r || r.active === false || r.deleted) return null;
        const id = pick(r, ['id', 'storeId', '_id']), name = pick(r, ['name', 'storeName']);
        if (id === undefined || !name) return null;
        const location = pick(r, ['location', 'address']) || '';
        return {
            id: String(id), name: String(name),
            location: String(location),
            area: String(pick(r, ['area', 'building', 'zone']) || location.split(',').pop().trim() || 'Campus'),
            contact: String(pick(r, ['contact', 'phone', 'contactNumber', 'mobile']) || ''),
            email: String(pick(r, ['email']) || ''),
            open: hourOf(pick(r, ['open', 'opening', 'openTime', 'opensAt'])),
            close: hourOf(pick(r, ['close', 'closing', 'closeTime', 'closesAt'])),
            description: String(pick(r, ['description', 'about']) || '')
        };
    }

    function normProduct(r) {
        if (!r || r.active === false || r.deleted) return null;
        const id = pick(r, ['id', 'productId', '_id']), name = pick(r, ['name', 'productName']);
        const storeId = pick(r, ['storeId', 'store_id', 'store']);
        if (id === undefined || !name || storeId === undefined) return null;
        const stock = Number(pick(r, ['stock', 'quantity', 'qty']));
        const flag = pick(r, ['available', 'isAvailable', 'inStock']);
        return {
            id: String(id), storeId: String(storeId), name: String(name),
            category: String(pick(r, ['category', 'type']) || 'Others'),
            price: Number(pick(r, ['price', 'cost'])) || 0,
            description: String(pick(r, ['description', 'details']) || ''),
            stock: Number.isFinite(stock) ? stock : null,
            available: flag !== undefined ? Boolean(flag) : (Number.isFinite(stock) ? stock > 0 : true)
        };
    }

    /* ---------- who is signed in ---------- */
    const me = () => {
        const s = read('casiaSession', null);
        return s && s.email ? { email: s.email, name: s.name || s.email.split('@')[0] } : { email: 'guest', name: 'Guest' };
    };
    const first = (name) => String(name).split(' ')[0];

    /* ---------- stores and products ---------- */
    const stores = () => read(KEYS.stores, []).map(normStore).filter(Boolean);
    const products = () => {
        const ids = new Set(stores().map((s) => s.id));
        return read(KEYS.products, []).map(normProduct).filter((p) => p && ids.has(p.storeId));   // hide products of removed stores
    };

    /* ---------- talking to the server ---------- */
    async function api(method, url, body) {
        const response = await fetch(url, {
            method,
            credentials: 'same-origin',
            cache: 'no-store',
            headers: { 'Accept': 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) },
            body: body ? JSON.stringify(body) : undefined
        });
        const result = await response.json().catch(() => ({}));
        if (!response.ok || result.success === false) {
            const error = new Error(result.message || `Request failed (${response.status}).`);
            error.status = response.status;
            throw error;
        }
        return result;
    }
    const notice = (message) => { if (typeof UI !== 'undefined') UI.toast(message); else console.warn(message); };

    // The catalog (and everyone's ratings and reviews) is read from the
    // authenticated CASIA backend; localStorage is only a display cache.
    async function loadCatalog() {
        const [result] = await Promise.all([
            api('GET', '/api/student/catalog'),
            loadFeedback({ notify: false })        // never rejects; see below
        ]);
        write(KEYS.stores, Array.isArray(result.stores) ? result.stores : []);
        write(KEYS.products, Array.isArray(result.products) ? result.products : []);
        listeners.forEach((fn) => fn('casiaCatalog'));
        return result;
    }
    const store = (id) => stores().find((s) => s.id === String(id));
    const product = (id) => products().find((p) => p.id === String(id));
    const item = (id) => store(id) || product(id);
    const isProduct = (it) => Boolean(it) && 'storeId' in it;
    const productsOf = (storeId) => products().filter((p) => p.storeId === storeId);
    const storeOf = (p) => store(p.storeId);

    const hour12 = (h) => { const whole = Math.floor(h), mins = Math.round((h - whole) * 60); return `${whole % 12 || 12}:${String(mins).padStart(2, '0')} ${whole < 12 ? 'AM' : 'PM'}`; };
    const hasHours = (s) => s.open !== undefined && s.close !== undefined;
    const hoursText = (s) => (hasHours(s) ? `${hour12(s.open)} – ${hour12(s.close)}` : 'Hours not listed');
    // true / false, or null when the store did not list its hours
    const isOpen = (s, d = new Date()) => {
        if (!hasHours(s)) return null;
        const h = d.getHours() + d.getMinutes() / 60;
        return s.open <= s.close ? h >= s.open && h < s.close : h >= s.open || h < s.close;
    };

    /* ---------- shared feedback: ratings, reviews, helpful votes ---------- */
    const emptyFeedback = () => ({ email: null, ratings: {}, mine: {}, reviews: [] });
    const feedback = () => {
        const f = read(KEYS.feedback, null);
        return f && f.email === me().email ? f : emptyFeedback();    // never show another student's copy
    };
    const saveFeedback = (f) => write(KEYS.feedback, { ...f, email: me().email });

    let inflight = 0, warned = false;       // changes still being saved to the server

    // Fetch everyone's ratings and reviews. Resolves to null (instead of
    // rejecting) so a feedback problem can never stop the catalog from loading.
    async function loadFeedback({ notify = true } = {}) {
        if (inflight > 0) return null;                  // a change is being saved; it reloads when done
        try {
            const r = await api('GET', '/api/student/feedback');
            if (inflight > 0) return null;
            saveFeedback({ ratings: r.ratings || {}, mine: r.mine || {}, reviews: Array.isArray(r.reviews) ? r.reviews : [] });
            if (notify) listeners.forEach((fn) => fn('casiaFeedback'));
            return r;
        } catch (error) {
            console.error('Student feedback load:', error);
            if (!warned && error.status !== 401 && error.status !== 403) {
                warned = true;
                notice('Ratings and reviews could not be loaded right now.');
            }
            return null;
        }
    }

    // Save a change in the background. The page already shows the change; if
    // the server refuses it, the server's version is reloaded so the page tells
    // the truth again.
    async function persist(request, failMessage) {
        inflight++;
        try { await request(); }
        catch (error) { notice(error.message || failMessage); }
        finally { inflight--; }
        if (inflight === 0) await loadFeedback();
    }

    /* ----- star ratings (store overall experience, and products) ----- */
    const myRating = (id) => feedback().mine[id] || null;      // { n, tags, at } or null

    // keep the visible star counts in step with a change made on this page
    function bump(f, id, from, to) {
        const dist = ((f.ratings[id] || {}).dist || [0, 0, 0, 0, 0]).slice();
        if (from) dist[from - 1] = Math.max(0, dist[from - 1] - 1);
        if (to) dist[to - 1] += 1;
        f.ratings[id] = { dist, count: dist.reduce((a, b) => a + b, 0) };
    }

    function rate(id, n, tags = []) {
        const f = feedback();
        bump(f, id, (f.mine[id] || {}).n, n);
        f.mine[id] = { n, tags: [...tags], at: new Date().toISOString() };
        saveFeedback(f);
        persist(() => api('PUT', '/api/student/ratings', { targetId: id, rating: n, tags }), 'Your rating could not be saved.');
    }
    function clearRating(id) {
        const f = feedback();
        if (!f.mine[id]) return;
        bump(f, id, f.mine[id].n, 0);
        delete f.mine[id];
        saveFeedback(f);
        persist(() => api('DELETE', `/api/student/ratings/${encodeURIComponent(id)}`), 'Your rating could not be removed.');
    }

    // average, number of ratings and the 1-5 star split, from ALL students' ratings
    function summary(id) {
        const entry = feedback().ratings[id];
        const dist = entry && Array.isArray(entry.dist) ? entry.dist : [0, 0, 0, 0, 0];
        const count = dist.reduce((a, b) => a + b, 0);
        const avg = count ? dist.reduce((t, c, i) => t + c * (i + 1), 0) / count : 0;
        return { avg, count, dist };
    }

    /* ----- reviews and feedback ----- */
    // each review: { id, targetId, type, text, author, mine, date, edited, helpful, voted }
    const newestFirst = (a, b) => String(b.date).localeCompare(String(a.date));
    const reviewsAll = () => feedback().reviews.filter((r) => item(r.targetId));
    const reviewsFor = (targetId) => reviewsAll().filter((r) => r.targetId === targetId).sort(newestFirst);
    const myReviews = () => reviewsAll().filter((r) => r.mine).sort(newestFirst);

    // Posting waits for the server (it checks the text) and rejects with its message.
    async function addReview({ targetId, type, text }) {
        inflight++;
        try { await api('POST', '/api/student/reviews', { targetId, type, text }); }
        finally { inflight--; }
        await loadFeedback();
    }
    function updateReview(id, text) {
        const f = feedback();
        const r = f.reviews.find((x) => x.id === id && x.mine);
        if (!r) return;
        r.text = text; r.edited = true;
        saveFeedback(f);
        persist(() => api('PATCH', `/api/student/reviews/${encodeURIComponent(id)}`, { text }), 'Your review could not be updated.');
    }
    function deleteReview(id) {
        const f = feedback();
        if (!f.reviews.some((x) => x.id === id && x.mine)) return;
        f.reviews = f.reviews.filter((x) => x.id !== id);
        saveFeedback(f);
        persist(() => api('DELETE', `/api/student/reviews/${encodeURIComponent(id)}`), 'Your review could not be deleted.');
    }

    // "helpful" votes: one per student, not on your own review
    const reviewById = (id) => feedback().reviews.find((r) => r.id === id);
    const helpfulCount = (id) => (reviewById(id) || {}).helpful || 0;
    const iFoundHelpful = (id) => Boolean((reviewById(id) || {}).voted);
    function toggleHelpful(id) {
        const f = feedback();
        const r = f.reviews.find((x) => x.id === id);
        if (!r || r.mine) return false;
        r.voted = !r.voted;
        r.helpful = Math.max(0, (r.helpful || 0) + (r.voted ? 1 : -1));
        saveFeedback(f);
        persist(() => api('POST', `/api/student/reviews/${encodeURIComponent(id)}/helpful`), 'Your vote could not be saved.');
        return true;
    }

    /* ---------- favorites / bookmarks ---------- */
    const favsAll = () => read(KEYS.favs, {});
    const favs = () => (favsAll()[me().email] || []).filter((f) => item(f.id));   // [{ id, at, note }]
    const isFav = (id) => favs().some((f) => f.id === id);
    function toggleFav(id) {
        const all = favsAll(), mine = all[me().email] || [];
        const on = mine.some((f) => f.id === id);
        all[me().email] = on ? mine.filter((f) => f.id !== id) : [...mine, { id, at: new Date().toISOString(), note: '' }];
        write(KEYS.favs, all);
        return !on;
    }
    function setNote(id, note) {
        const all = favsAll();
        all[me().email] = (all[me().email] || []).map((f) => (f.id === id ? { ...f, note } : f));
        write(KEYS.favs, all);
    }
    function clearFavs() {
        const all = favsAll();
        all[me().email] = [];
        write(KEYS.favs, all);
    }

    /* ---------- availability watch list ("tell me when it is back") ---------- */
    const watchAll = () => read(KEYS.watch, {});
    const watchList = () => (watchAll()[me().email] || []).filter((id) => product(id));
    const isWatching = (id) => watchList().includes(id);
    function toggleWatch(id) {
        const all = watchAll(), mine = all[me().email] || [];
        const on = mine.includes(id);
        all[me().email] = on ? mine.filter((x) => x !== id) : [...mine, id];
        write(KEYS.watch, all);
        return !on;
    }

    /* ---------- recent searches and recently viewed ---------- */
    const recent = (kind) => (read(KEYS.recent, {})[kind] || []);
    function addRecent(kind, q) {
        const text = q.trim();
        if (text.length < 2) return;
        const all = read(KEYS.recent, {});
        all[kind] = [text, ...(all[kind] || []).filter((x) => x.toLowerCase() !== text.toLowerCase())].slice(0, 6);
        write(KEYS.recent, all);
    }
    function clearRecent(kind) {
        const all = read(KEYS.recent, {});
        all[kind] = [];
        write(KEYS.recent, all);
    }
    const viewed = () => read(KEYS.viewed, []).filter((id) => item(id));
    function pushViewed(id) {
        write(KEYS.viewed, [id, ...read(KEYS.viewed, []).filter((x) => x !== id)].slice(0, 8));
    }

    // availability the student last saw (used to spot "back in stock")
    const seen = () => read(KEYS.seen, {});
    const saveSeen = (map) => write(KEYS.seen, map);

    /* ---------- live updates: another tab (a store account) changed the data ---------- */
    const listeners = [];
    window.addEventListener('storage', (e) => { if (e.key && e.key.startsWith('casia')) listeners.forEach((fn) => fn(e.key)); });
    const onChange = (fn) => listeners.push(fn);

    return {
        KEYS, read, write, me, first, loadCatalog, loadFeedback,
        stores, products, store, product, item, isProduct, productsOf, storeOf, hoursText, hasHours, isOpen,
        myRating, rate, clearRating, summary,
        reviewsAll, reviewsFor, myReviews, addReview, updateReview, deleteReview, helpfulCount, iFoundHelpful, toggleHelpful,
        favs, isFav, toggleFav, setNote, clearFavs,
        watchList, isWatching, toggleWatch,
        recent, addRecent, clearRecent, viewed, pushViewed, seen, saveSeen,
        onChange
    };
})();