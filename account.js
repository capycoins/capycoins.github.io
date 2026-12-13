/* account.js - authenticated wallet sync and usernames.
   Load after supabaseClient.js (and auth.js where used).
   Signed-in balances and Daily Spin results are server-authoritative. */
(function () {
  'use strict';

  var KEY = 'capycoins_wallet_v1';
  var OLD = 'capycoins_clicker_v1';
  var META = 'capycoins_sync_v1';
  var NAME_RE = /^[A-Za-z0-9_]{3,16}$/;
  var MAX_DAYS = 60;
  var LOCK_TTL = 60000;
  var GKEYS = {
    spin: 'capycoins_spin_v1',
    stack: 'capy_stack_best',
    dash: 'capycoins_dash_best',
    catch: 'capycoins_catch_best',
    whack: 'capycoins_whack_v1',
    fisher: 'capycoins_fisher_bag_v1',
    merge: 'capycoins_merge_best'
  };
  var IS_GAME = /\/games\//.test(location.pathname);
  var script = document.currentScript;
  var ASK = !(script && script.dataset.prompt === 'false');
  var client = null;
  try { client = window.supabaseClient; } catch (e) {}

  var listeners = [];
  var syncPromise = null;
  var lastSig = '';
  var tabId = claimId();
  var A = window.CapyAccount = {
    supported: !!(client && client.auth && client.from && client.rpc),
    user: null,
    profile: null,
    ready: false,
    status: 'signed-out',
    lastSync: null,
    onChange: function (cb) { if (typeof cb === 'function') listeners.push(cb); },
    syncNow: syncNow,
    promptUsername: promptUsername,
    utcDay: utcDay
  };

  function emit() {
    listeners.forEach(function (f) { try { f(A); } catch (e) {} });
    window.dispatchEvent(new CustomEvent('capy-account'));
  }
  function walletChanged() { window.dispatchEvent(new CustomEvent('capy-wallet-changed')); }
  function num(v) { v = Number(v); return isFinite(v) ? v : 0; }
  function int(v) {
    v = Number(v);
    return isFinite(v) ? Math.max(-2147483648, Math.min(2147483647, Math.trunc(v))) : 0;
  }
  function readJSON(key) {
    try { return JSON.parse(localStorage.getItem(key) || 'null'); } catch (e) { return null; }
  }
  function writeJSON(key, val) {
    try { localStorage.setItem(key, JSON.stringify(val)); return true; } catch (e) { return false; }
  }
  function readInt(key) {
    try { return parseInt(localStorage.getItem(key), 10) || 0; } catch (e) { return 0; }
  }
  function writeInt(key, n) {
    try { localStorage.setItem(key, String(n)); } catch (e) {}
  }
  function removeKey(key) { try { localStorage.removeItem(key); } catch (e) {} }
  function claimId() {
    if (window.crypto && typeof window.crypto.randomUUID === 'function') return window.crypto.randomUUID();
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function (c) {
      var r = Math.random() * 16 | 0;
      var v = c === 'x' ? r : (r & 3 | 8);
      return v.toString(16);
    });
  }
  function utcDay(date) {
    var d = date ? new Date(date) : new Date();
    return isNaN(d.getTime()) ? '' : d.toISOString().slice(0, 10);
  }
  function isDayString(s) { return typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s); }

  /* ---------- local wallet ---------- */
  function readW() {
    var w = { total: 0, clicks: 0, best: 0, days: {}, games: {} };
    try {
      var s = JSON.parse(localStorage.getItem(KEY) || 'null');
      if (s && typeof s.total === 'number') {
        w.total = Math.max(0, num(s.total));
        w.clicks = Math.max(0, int(s.clicks));
        w.best = Math.max(0, int(s.best));
        w.days = s.days && typeof s.days === 'object' && !Array.isArray(s.days) ? s.days : {};
        w.games = s.games && typeof s.games === 'object' && !Array.isArray(s.games) ? s.games : {};
      } else {
        var o = JSON.parse(localStorage.getItem(OLD) || 'null');
        if (o) {
          w.total = Math.max(0, num(o.cents));
          w.clicks = Math.max(0, int(o.clicks));
          w.best = Math.max(0, int(o.best));
          w.games.clicker = w.total;
        }
      }
    } catch (e) {}
    return w;
  }
  function writeW(w) { return writeJSON(KEY, w); }

  /* ---------- local game statistics ---------- */
  function readGameStats() {
    var o = {}, s;
    s = readJSON(GKEYS.spin);
    if (s && isDayString(s.last)) o.spin = { last: s.last, prize: int(s.prize) };
    s = readInt(GKEYS.stack); if (s > 0) o.stack = { best: s };
    s = readInt(GKEYS.dash); if (s > 0) o.dash = { best: s };
    s = readInt(GKEYS.catch); if (s > 0) o.catch = { best: s };
    s = readInt(GKEYS.merge); if (s > 0) o.merge = { best: s };
    s = readJSON(GKEYS.whack);
    if (s && typeof s === 'object') {
      o.whack = {
        rounds: Math.max(0, int(s.rounds)),
        whacks: Math.max(0, int(s.whacks)),
        best: Math.max(0, int(s.best)),
        streak: Math.max(0, int(s.streak))
      };
    }
    s = readJSON(GKEYS.fisher);
    if (s && typeof s === 'object') {
      o.fisher = {
        caught: Math.max(0, int(s.caught)),
        inv: s.inv && typeof s.inv === 'object' && !Array.isArray(s.inv) ? s.inv : {}
      };
    }
    return o;
  }

  /* The spin cache is reconciled with the server. On ordinary pages, other
     stats are hydrated from the server while preserving only changes made
     after the claim snapshot. */
  function hydrateGameStats(st, gamePage, statsAtClaim) {
    st = st && typeof st === 'object' ? st : {};
    statsAtClaim = statsAtClaim && typeof statsAtClaim === 'object' ? statsAtClaim : {};
    var current = readGameStats();

    /* Preserve a spin request created while this RPC was in flight. Its prize
       is still not trusted; the next sync sends only the request sentinel. */
    var spinChangedDuringRequest = JSON.stringify(current.spin || null) !==
      JSON.stringify(statsAtClaim.spin || null);
    if (spinChangedDuringRequest && current.spin && isDayString(current.spin.last)) {
      writeJSON(GKEYS.spin, current.spin);
    } else if (st.spin && isDayString(st.spin.last)) {
      writeJSON(GKEYS.spin, { last: st.spin.last, prize: Math.max(0, int(st.spin.prize)) });
    } else {
      removeKey(GKEYS.spin);
    }
    if (gamePage) return; /* A running game owns its in-memory copy. */

    /* Preserve only stat changes made after the claim snapshot. This prevents
       a dashboard sync from erasing activity in another open game tab, while
       old anonymous data is still replaced by the server on first sign-in. */
    ['stack', 'dash', 'catch'].forEach(function (g) {
      var currentBest = current[g] ? Math.max(0, int(current[g].best)) : 0;
      var claimedBest = statsAtClaim[g] ? Math.max(0, int(statsAtClaim[g].best)) : 0;
      var serverBest = st[g] ? Math.max(0, int(st[g].best)) : 0;
      writeInt(GKEYS[g], currentBest > claimedBest ? Math.max(currentBest, serverBest) : serverBest);
    });

    var cw = current.whack || {}, bw = statsAtClaim.whack || {}, sw = st.whack || {};
    writeJSON(GKEYS.whack, {
      rounds: Math.max(0, int(sw.rounds)) + Math.max(0, int(cw.rounds) - int(bw.rounds)),
      whacks: Math.max(0, int(sw.whacks)) + Math.max(0, int(cw.whacks) - int(bw.whacks)),
      best: Math.min(1000000, Math.max(int(sw.best), int(cw.best) > int(bw.best) ? int(cw.best) : 0)),
      streak: Math.min(10000, Math.max(int(sw.streak), int(cw.streak) > int(bw.streak) ? int(cw.streak) : 0))
    });

    var cf = current.fisher || { caught: 0, inv: {} };
    var bf = statsAtClaim.fisher || { caught: 0, inv: {} };
    var sf = st.fisher || { caught: 0, inv: {} };
    var mergedInv = Object.assign({}, sf.inv && typeof sf.inv === 'object' ? sf.inv : {});
    var invKeys = {};
    Object.keys(cf.inv || {}).forEach(function (k) { invKeys[k] = true; });
    Object.keys(bf.inv || {}).forEach(function (k) { invKeys[k] = true; });
    Object.keys(invKeys).forEach(function (k) {
      var delta = int((cf.inv || {})[k]) - int((bf.inv || {})[k]);
      if (delta !== 0) {
        var updated = Math.max(0, int(mergedInv[k]) + delta);
        if (updated) mergedInv[k] = updated;
        else delete mergedInv[k];
      }
    });
    writeJSON(GKEYS.fisher, {
      inv: mergedInv,
      caught: Math.max(0, int(sf.caught)) + Math.max(0, int(cf.caught) - int(bf.caught))
    });
  }

  /* ---------- server-acknowledged baseline ---------- */
  function getMeta() {
    var m = readJSON(META);
    return m && typeof m === 'object' && !Array.isArray(m) ? m : {};
  }
  function setMeta(m) { return writeJSON(META, m); }
  function deltas(now, base) {
    var out = {};
    Object.keys(now || {}).forEach(function (k) {
      var d = num(now[k]) - num((base || {})[k]);
      if (d > 0) out[k] = Math.floor(d);
    });
    return out;
  }
  function pruneDays(map) {
    var keys = Object.keys(map || {}).sort().slice(-MAX_DAYS), out = {};
    keys.forEach(function (k) { out[k] = Math.max(0, num(map[k])); });
    return out;
  }
  function pendingProgress(w, gs, meta) {
    var baseStats = meta.stats || {};
    var games = deltas(w.games, meta.games);
    /* spin is a request, not a client-selected payout. The only accepted value
       is the sentinel 1; Postgres generates the actual prize. */
    delete games.spin;
    var serverSpinDay = baseStats.spin && baseStats.spin.last ? String(baseStats.spin.last) : '';
    if (gs.spin && isDayString(gs.spin.last) && gs.spin.last > serverSpinDay) games.spin = 1;

    var p = {
      total: Math.max(0, num(w.total) - num(meta.base)),
      clicks: Math.max(0, int(w.clicks) - int(meta.clicks)),
      best: Math.max(0, int(w.best)),
      games: games,
      stats: {}
    };
    ['stack', 'dash', 'catch'].forEach(function (g) {
      if (gs[g] && int(gs[g].best) > 0) p.stats[g] = { best: Math.min(1000000, Math.max(0, int(gs[g].best))) };
    });
    if (gs.whack) {
      var bw = baseStats.whack || {};
      p.stats.whack = {
        rounds: Math.max(0, int(gs.whack.rounds) - int(bw.rounds)),
        whacks: Math.max(0, int(gs.whack.whacks) - int(bw.whacks)),
        best: Math.min(1000000, Math.max(0, int(gs.whack.best))),
        streak: Math.min(10000, Math.max(0, int(gs.whack.streak)))
      };
    }
    if (gs.fisher) {
      var bf = baseStats.fisher || {};
      var binv = bf.inv && typeof bf.inv === 'object' ? bf.inv : {};
      var inv = {}, keys = {};
      Object.keys(gs.fisher.inv || {}).forEach(function (k) { keys[k] = true; });
      Object.keys(binv).forEach(function (k) { keys[k] = true; });
      Object.keys(keys).forEach(function (k) {
        var d = int((gs.fisher.inv || {})[k]) - int(binv[k]);
        if (d !== 0) inv[k] = d;
      });
      p.stats.fisher = {
        caught: Math.max(0, int(gs.fisher.caught) - int(bf.caught)),
        inv: inv
      };
    }
    /* Spin is intentionally absent from p.stats; it is owned by the RPC. */
    return p;
  }
  function localSig() {
    var w = readW(), gs = readGameStats();
    return JSON.stringify([w.total, w.clicks, w.best, w.days, w.games, gs]);
  }
  function resetLocal() {
    writeW({ total: 0, clicks: 0, best: 0, days: {}, games: {} });
    Object.keys(GKEYS).forEach(function (g) { removeKey(GKEYS[g]); });
    walletChanged();
  }

  /* ---------- cross-tab serialization ---------- */
  function delay(ms) { return new Promise(function (resolve) { setTimeout(resolve, ms); }); }

  async function withFallbackLease(uid, work) {
    /* Web Locks is the primary lock. This lease is a compatibility fallback for
       browsers without it; its token verification and settle delay reduce races,
       but Web Locks remains the stronger cross-tab primitive. */
    var key = 'capycoins_sync_lock_v1:' + uid;
    var token = tabId + ':' + claimId();
    var end = Date.now() + 30000;
    var acquired = false;
    while (Date.now() < end) {
      var now = Date.now();
      var old = readJSON(key);
      if (!old || !old.expires || old.expires < now) {
        writeJSON(key, { token: token, expires: now + LOCK_TTL });
        await delay(90 + Math.floor(Math.random() * 80));
        var check = readJSON(key);
        if (check && check.token === token) { acquired = true; break; }
      }
      await delay(100 + Math.floor(Math.random() * 120));
    }
    if (!acquired) throw new Error('Could not acquire the cross-tab sync lock. Please retry.');
    var heartbeat = setInterval(function () {
      var lock = readJSON(key);
      if (lock && lock.token === token) writeJSON(key, { token: token, expires: Date.now() + LOCK_TTL });
    }, 15000);
    try { return await work(); }
    finally {
      clearInterval(heartbeat);
      var lock = readJSON(key);
      if (lock && lock.token === token) removeKey(key);
    }
  }

  function withSyncLock(uid, work) {
    if (navigator.locks && typeof navigator.locks.request === 'function') {
      return navigator.locks.request('capycoins-sync:' + uid, { mode: 'exclusive' }, work);
    }
    return withFallbackLease(uid, work);
  }

  /* ---------- sync ---------- */
  function syncNow() {
    if (!A.supported || !A.user) return Promise.resolve({ ok: false, reason: 'not-signed-in' });
    if (syncPromise) return syncPromise;
    var uid = A.user.id;
    syncPromise = withSyncLock(uid, function () { return syncLocked(uid); })
      .catch(function (e) {
        A.status = 'error';
        if (window.console) console.warn('capycoins: could not save progress', e);
        return { ok: false, error: e };
      })
      .finally(function () {
        syncPromise = null;
        emit();
      });
    return syncPromise;
  }

  function hasUnsyncedProgress() {
    var meta = getMeta();
    var w = readW();
    var gs = readGameStats();
    var baseStats = meta.stats || {};
    var gameDeltas = deltas(w.games, meta.games);
    delete gameDeltas.spin;
    if (Object.keys(gameDeltas).length) return true;
    if (Math.min(25, Math.max(0, w.best)) > num(meta.best)) return true;

    var serverSpinDay = baseStats.spin && baseStats.spin.last ? String(baseStats.spin.last) : '';
    if (gs.spin && isDayString(gs.spin.last) && gs.spin.last > serverSpinDay) return true;

    ['stack', 'dash', 'catch'].forEach(function (g) {
      var currentBest = gs[g] ? int(gs[g].best) : 0;
      var serverBest = baseStats[g] ? int(baseStats[g].best) : 0;
      if (Math.min(1000000, currentBest) > serverBest) gameDeltas['__' + g] = 1;
    });
    if (Object.keys(gameDeltas).length) return true;

    var cw = gs.whack || {}, bw = baseStats.whack || {};
    if (int(cw.rounds) > int(bw.rounds) || int(cw.whacks) > int(bw.whacks) ||
        Math.min(1000000, int(cw.best)) > int(bw.best) || Math.min(10000, int(cw.streak)) > int(bw.streak)) return true;

    var cf = gs.fisher || {}, bf = baseStats.fisher || {};
    if (int(cf.caught) > int(bf.caught)) return true;
    var invKeys = {};
    Object.keys(cf.inv || {}).forEach(function (k) { invKeys[k] = true; });
    Object.keys((bf && bf.inv) || {}).forEach(function (k) { invKeys[k] = true; });
    return Object.keys(invKeys).some(function (k) {
      return int((cf.inv || {})[k]) !== int(((bf && bf.inv) || {})[k]);
    });
  }

  async function syncLocked(uid) {
    var result;
    /* Drain progress that arrived while an earlier RPC was in flight. This is
       especially important before sign-out. Bound the loop so an active game
       tab cannot keep a sign-out request waiting forever. */
    for (var pass = 0; pass < 3; pass++) {
      result = await syncLockedOnce(uid);
      if (!result || !result.ok) return result;
      if (!hasUnsyncedProgress()) return result;
    }
    if (hasUnsyncedProgress()) {
      return { ok: false, reason: 'progress-still-changing' };
    }
    return result;
  }

  async function syncLockedOnce(uid) {
    if (!A.user || A.user.id !== uid) return { ok: false, reason: 'account-changed' };
    A.status = 'syncing';
    emit();
    var meta = getMeta();

    if (meta.uid && meta.uid !== uid) {
      resetLocal();
      meta = { v: 4, uid: uid, base: 0, clicks: 0, best: 0, days: {}, games: {}, stats: {} };
      if (!setMeta(meta)) throw new Error('Could not persist account state locally. Free browser storage and retry.');
    } else if (!meta.uid) {
      /* Do not import anonymous wallet/stat counters. Establish the current
         browser state as a baseline; server-owned state replaces it below. */
      var initialW = readW();
      var initialG = readGameStats();
      meta = {
        v: 4,
        uid: uid,
        base: initialW.total,
        clicks: initialW.clicks,
        best: initialW.best,
        days: initialW.days,
        games: initialW.games,
        stats: initialG
      };
      if (!setMeta(meta)) throw new Error('Could not persist account state locally. Free browser storage and retry.');
    }

    var pending = meta.pending;
    if (!pending || !pending.id || !pending.progress || !pending.wallet || !pending.gameStats) {
      var currentW = readW();
      var currentG = readGameStats();
      pending = {
        id: claimId(),
        progress: pendingProgress(currentW, currentG, meta),
        wallet: currentW,
        gameStats: currentG
      };
      meta.pending = pending;
      if (!setMeta(meta)) throw new Error('Could not persist the pending claim. No server request was sent.');
    }

    var p = pending.progress;
    var params = {
      p_claim_id: pending.id,
      p_games: p.games || {},
      p_clicks: p.clicks || 0,
      p_best: p.best || 0,
      p_stats: p.stats || {},
      p_tz_offset: new Date().getTimezoneOffset()
    };
    var r = await client.rpc('secure_sync_progress', params);
    if (r.error && /p_tz_offset/i.test(String(r.error.message || r.error.details || ''))) {
      delete params.p_tz_offset;
      r = await client.rpc('secure_sync_progress', params);
    }
    if (r.error) throw r.error;
    var snap = r.data;
    if (!snap || typeof snap !== 'object' || snap.total_cents == null) {
      throw new Error('secure_sync_progress returned no valid snapshot');
    }

    /* A different tab may have acknowledged this claim while this tab was
       waiting. Never apply an already-consumed claim response a second time. */
    var latest = getMeta();
    if (latest.uid !== uid || !latest.pending || latest.pending.id !== pending.id) {
      return { ok: true, applied: false, snapshot: snap };
    }
    applySnapshot(snap, pending.wallet, pending.gameStats, uid, pending.id);
    A.status = 'saved';
    checkGifts();
    A.lastSync = new Date().toISOString();
    lastSig = localSig();
    return { ok: true, applied: true, snapshot: snap };
  }

  function applySnapshot(snap, walletAtClaim, statsAtClaim, uid, claimIdForApply) {
    var currentW = readW();
    var snapDays = snap.days && typeof snap.days === 'object' ? snap.days : {};
    var snapGames = snap.games && typeof snap.games === 'object' ? snap.games : {};
    var serverStats = snap.game_stats && typeof snap.game_stats === 'object' ? snap.game_stats : {};
    var newDays = {}, newGames = {}, extra;

    Object.keys(snapDays).forEach(function (d) { newDays[d] = num(snapDays[d]); });
    Object.keys(currentW.days || {}).forEach(function (d) {
      extra = num(currentW.days[d]) - num((walletAtClaim.days || {})[d]);
      if (extra > 0) newDays[d] = num(newDays[d]) + extra;
    });
    Object.keys(snapGames).forEach(function (g) { newGames[g] = num(snapGames[g]); });
    Object.keys(currentW.games || {}).forEach(function (g) {
      extra = num(currentW.games[g]) - num((walletAtClaim.games || {})[g]);
      if (extra > 0) newGames[g] = num(newGames[g]) + extra;
    });

    var rawWallet = readJSON(KEY);
    var alreadyApplied = rawWallet && rawWallet._lastAppliedClaim === claimIdForApply;
    if (!alreadyApplied && !writeW({
      total: num(snap.total_cents) + Math.max(0, num(currentW.total) - num(walletAtClaim.total)),
      clicks: int(snap.clicks) + Math.max(0, int(currentW.clicks) - int(walletAtClaim.clicks)),
      best: Math.min(25, Math.max(int(currentW.best), int(snap.best_cps))),
      days: pruneDays(newDays),
      games: newGames,
      _lastAppliedClaim: claimIdForApply
    })) throw new Error('Could not save the acknowledged wallet locally. The claim will be retried.');

    /* The marker makes recovery idempotent if the browser stops between the
       wallet write and clearing META.pending. */
    if (!alreadyApplied) hydrateGameStats(serverStats, IS_GAME, statsAtClaim);
    var baselineStats = IS_GAME ? Object.assign({}, statsAtClaim || {}) : serverStats;
    if (serverStats.spin) baselineStats.spin = serverStats.spin;
    else delete baselineStats.spin;
    if (!setMeta({
      v: 4,
      uid: uid,
      base: num(snap.total_cents),
      clicks: int(snap.clicks),
      best: int(snap.best_cps),
      days: pruneDays(snapDays),
      games: snapGames,
      stats: baselineStats
    })) throw new Error('Could not save the sync baseline locally. The claim will be retried.');
    if (A.profile) A.profile.total_cents = num(snap.total_cents);
    walletChanged();
  }

  /* ---------- profile and auth lifecycle ---------- */
  async function loadProfile() {
    var r = await client.from('profiles').select('username,total_cents').eq('id', A.user.id).maybeSingle();
    if (r.error) throw r.error;
    if (!r.data) {
      var ins = await client.from('profiles').insert({ id: A.user.id });
      if (ins.error && ins.error.code !== '23505') throw ins.error;
      A.profile = { username: null, total_cents: 0 };
    } else {
      A.profile = { username: r.data.username, total_cents: Number(r.data.total_cents) };
    }
  }

  async function onSession(session, force) {
    var u = (session && session.user) || null;
    if (!force && A.ready && (u ? u.id : null) === (A.user ? A.user.id : null)) return;
    A.user = u;
    if (!u) {
      A.profile = null;
      A.status = 'signed-out';
      A.ready = true;
      emit();
      return;
    }
    try { await loadProfile(); }
    catch (e) {
      if (window.console) console.warn('capycoins: profile', e);
      A.profile = A.profile || { username: null, total_cents: 0 };
    }
    A.ready = true;
    emit();
    await syncNow();
    if (ASK && A.profile && !A.profile.username) {
      var asked = false;
      try { asked = sessionStorage.getItem('capy_asked'); } catch (e) {}
      if (!asked) {
        try { sessionStorage.setItem('capy_asked', '1'); } catch (e) {}
        promptUsername(true);
      }
    }
  }

  /* ---------- username dialog ---------- */
  var dlg, input, msg, title, sub, later;
  function buildDialog() {
    var st = document.createElement('style');
    st.textContent =
      '.capy-dlg{position:fixed;margin:auto;border:3px solid #4a2c1d;border-radius:26px;padding:26px 28px 22px;background:#fff7ee;color:#4a2c1d;max-width:400px;width:calc(100% - 32px);box-shadow:0 8px 0 #4a2c1d;font-family:Fredoka,"Arial Rounded MT Bold","Trebuchet MS",sans-serif;font-size:1.05rem}' +
      '.capy-dlg::backdrop{background:rgba(74,44,29,.5)}' +
      '.capy-dlg h2{font-family:Chewy,"Comic Sans MS",cursive;font-weight:400;font-size:2rem;margin:0 0 4px}' +
      '.capy-dlg p{margin:0 0 10px;color:#7a5240;font-size:1rem}' +
      '.capy-dlg input{width:100%;font:inherit;padding:10px 14px;border:3px solid #4a2c1d;border-radius:16px;background:#fff;color:#4a2c1d}' +
      '.capy-dlg .msg{min-height:1.4em;margin:8px 0 0;color:#c2410c;font-weight:500}' +
      '.capy-dlg .row{display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-top:12px}' +
      '.capy-dlg .go{font:inherit;font-weight:600;padding:10px 24px;border-radius:999px;border:3px solid #4a2c1d;background:#ffe08a;color:#4a2c1d;box-shadow:0 4px 0 #4a2c1d;cursor:pointer}' +
      '.capy-dlg .go:disabled{opacity:.6}' +
      '.capy-dlg .later{font:inherit;background:none;border:0;color:#7a5240;text-decoration:underline dotted;cursor:pointer}';
    document.head.appendChild(st);
    dlg = document.createElement('dialog');
    dlg.className = 'capy-dlg';
    dlg.setAttribute('aria-labelledby', 'capyNameTitle');
    dlg.innerHTML = '<h2 id="capyNameTitle"></h2><p class="sub"></p><form novalidate>' +
      '<label for="capyNameInput" style="position:absolute;left:-9999px">Username</label>' +
      '<input id="capyNameInput" maxlength="16" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="capy_fan">' +
      '<p class="msg" role="alert"></p><div class="row"><button class="go" type="submit">Save username</button>' +
      '<button class="later" type="button">Maybe later</button></div></form>';
    document.body.appendChild(dlg);
    title = dlg.querySelector('h2');
    sub = dlg.querySelector('.sub');
    input = dlg.querySelector('input');
    msg = dlg.querySelector('.msg');
    later = dlg.querySelector('.later');
    later.addEventListener('click', function () { dlg.close(); });
    dlg.addEventListener('click', function (e) { if (e.target === dlg) dlg.close(); });
    dlg.querySelector('form').addEventListener('submit', async function (e) {
      e.preventDefault();
      var v = input.value.trim();
      var go = dlg.querySelector('.go');
      if (!NAME_RE.test(v)) {
        msg.textContent = 'Use 3 to 16 letters, numbers or underscores.';
        return;
      }
      go.disabled = true;
      msg.textContent = 'Saving…';
      try {
        var r = await client.from('profiles').update({ username: v }).eq('id', A.user.id).select('username').single();
        if (r.error) {
          msg.textContent = r.error.code === '23505' ? 'Sorry, that username is taken. Try another!' :
            r.error.code === '23514' ? 'Use 3 to 16 letters, numbers or underscores.' :
              'Could not save: ' + r.error.message;
        } else {
          A.profile.username = r.data.username;
          dlg.close();
          emit();
        }
      } catch (err) {
        msg.textContent = 'Could not save: ' + err.message;
      }
      go.disabled = false;
    });
  }

  function promptUsername(first) {
    if (!A.supported || !A.user) return;
    if (!dlg) buildDialog();
    var has = A.profile && A.profile.username;
    title.textContent = has ? 'Change username' : 'Pick a username';
    sub.textContent = has ? 'Pick a new name (3 to 16 letters, numbers or underscores).' :
      'Choose a name for your capycoins account. 3 to 16 letters, numbers or underscores.';
    later.textContent = first ? 'Maybe later' : 'Cancel';
    input.value = has ? A.profile.username : '';
    msg.textContent = '';
    if (dlg.showModal) dlg.showModal(); else dlg.setAttribute('open', '');
    input.focus();
  }

  /* ---------- gifts from partner websites ---------- */
  var GIFT_KEY = 'capycoins_gifts_seen', lastGiftCheck = 0, giftBox = null;
  function giftSeen(uid) { try { return (JSON.parse(localStorage.getItem(GIFT_KEY) || '{}')[uid]) | 0; } catch (e) { return 0; } }
  function setGiftSeen(uid, id) {
    try { var o = JSON.parse(localStorage.getItem(GIFT_KEY) || '{}'); o[uid] = id; localStorage.setItem(GIFT_KEY, JSON.stringify(o)); } catch (e) {}
  }
  function ccText(cents) { return window.CapyFormat ? window.CapyFormat.cc(cents) : (cents / 100).toFixed(2); }
  function showGifts(rows) {
    if (!giftBox) {
      var st = document.createElement('style');
      st.textContent =
        '.capy-gifts{position:fixed;left:50%;bottom:18px;transform:translateX(-50%);z-index:120;display:grid;gap:8px;width:min(380px,calc(100vw - 32px));pointer-events:none}' +
        '.capy-gift{background:#fff7ee;color:#4a2c1d;border:3px solid #4a2c1d;border-radius:18px;box-shadow:0 5px 0 #4a2c1d;padding:10px 14px;font-family:Fredoka,"Arial Rounded MT Bold","Trebuchet MS",sans-serif;font-size:1rem;line-height:1.3;animation:capygift .35s cubic-bezier(.3,1.5,.5,1)}' +
        '.capy-gift b{font-family:Chewy,"Comic Sans MS",cursive;font-weight:400;font-size:1.15rem}' +
        '.capy-gift small{display:block;color:#7a5240;font-size:.85rem}' +
        '@keyframes capygift{from{transform:translateY(30px);opacity:0}}' +
        '@media (prefers-reduced-motion:reduce){.capy-gift{animation:none}}';
      document.head.appendChild(st);
      giftBox = document.createElement('div'); giftBox.className = 'capy-gifts'; giftBox.setAttribute('role', 'status'); giftBox.setAttribute('aria-live', 'polite');
      document.body.appendChild(giftBox);
    }
    rows.slice(0, 3).forEach(function (r, i) {
      setTimeout(function () {
        var card = document.createElement('div'); card.className = 'capy-gift';
        card.append('🎁 ', (r.site_name || 'A partner site') + ' sent you ');          // textContent only: names and notes come from outside
        var b = document.createElement('b'); b.textContent = ccText(r.amount_cents) + ' capycoins'; card.append(b, '!');
        if (r.reason) { var s = document.createElement('small'); s.textContent = r.reason; card.append(s); }
        giftBox.appendChild(card);
        setTimeout(function () { card.remove(); }, 7000);
      }, i * 600);
    });
    if (rows.length > 3) {
      setTimeout(function () {
        var more = document.createElement('div'); more.className = 'capy-gift'; more.textContent = '🎁 …and ' + (rows.length - 3) + ' more gifts!';
        giftBox.appendChild(more); setTimeout(function () { more.remove(); }, 7000);
      }, 3 * 600);
    }
    window.dispatchEvent(new CustomEvent('capy-gift', { detail: rows }));
  }
  async function checkGifts() {
    if (!A.supported || !A.user || Date.now() - lastGiftCheck < 25000) return;
    lastGiftCheck = Date.now();
    try {
      var uid = A.user.id, r = await client.rpc('get_my_partner_credits', { after_id: giftSeen(uid) });
      if (r.error || !r.data || !r.data.length) return;          // quietly does nothing if the SQL has not been run
      var top = 0; r.data.forEach(function (g) { top = Math.max(top, Number(g.id)); });
      setGiftSeen(uid, top);
      showGifts(r.data);
    } catch (e) {}
  }

  /* ---------- startup and safe sign-out ---------- */
  if (A.supported) {
    client.auth.onAuthStateChange(function (ev, session) {
      if (ev === 'TOKEN_REFRESHED') return;
      setTimeout(function () { onSession(session, false); }, 0);
    });
    client.auth.getSession().then(function (r) {
      if (!A.ready) onSession(r.data && r.data.session, false);
    }).catch(function () {});

    var tick = 0;
    setInterval(function () {
      if (!A.user || document.hidden) return;
      tick++;
      var sig = localSig();
      if (sig !== lastSig || tick % 6 === 0) syncNow();
    }, 5000);
    document.addEventListener('visibilitychange', function () {
      if (document.hidden && A.user) syncNow();
    });
    window.addEventListener('pagehide', function () {
      /* Best effort only: browsers may terminate before an async RPC completes. */
      if (A.user) syncNow();
    });

    if (typeof window.handleSignOut === 'function') {
      var originalSignOut = window.handleSignOut;
      window.handleSignOut = async function () {
        var oldUid = A.user && A.user.id;
        var result = await syncNow();
        if (!result || !result.ok) {
          alert('Your progress has not been confirmed by the server. You are still signed in; please retry signing out when your connection is restored.');
          return false;
        }
        var signedOut = await originalSignOut.apply(this, arguments);
        if (signedOut === false) return false;
        /* Only clear the local account cache after sync and Supabase sign-out
           both succeed. A failed sign-out keeps its local state intact. */
        var meta = getMeta();
        if (!oldUid || !meta.uid || meta.uid === oldUid) {
          removeKey(KEY);
          removeKey(META);
          Object.keys(GKEYS).forEach(function (g) { removeKey(GKEYS[g]); });
          walletChanged();
        }
        return true;
      };
    }
  } else {
    A.ready = true;
  }
})();