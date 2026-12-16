/* capycoins Christmas switch  (temporary seasonal event)
 *
 * One file controls the whole event. Include it in <head> on every page:
 *   <script src="christmas.js"></script>          (index.html, play.html, ...)
 *   <script src="../christmas.js"></script>       (games/*.html)
 *
 * While the event is on it:
 *   - adds the `xmas` class to <html> (see christmas.css),
 *   - shows a banner with a countdown to Christmas + a Fisher loot link,
 *   - starts falling snow (still, not animated, under prefers-reduced-motion),
 *   - unhides any [data-xmas-only] elements (e.g. the help.html section),
 *   - Fisher drops the XMAS loot table (see games/capybara_fisher.html).
 *
 * Any page can ask:  if (window.CapyXmas && CapyXmas.on) { ...seasonal stuff... }
 *
 * To END the event: change END below (or delete this file / its <script> tags).
 * To TEST: open any page with ?xmas=on or ?xmas=off (remembered until ?xmas=reset).
 */
(function () {
  'use strict';
  var START = '12-01', END = '01-06';            // MM-DD, inclusive; the range may wrap over New Year
  var KEY = 'capycoins_xmas_override';
  function inSeason(date) {
    var d = date || new Date(), md = ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2);
    return START <= END ? (md >= START && md <= END) : (md >= START || md <= END);
  }
  var override = null;
  try {
    var q = new URLSearchParams(location.search).get('xmas');
    if (q === 'on' || q === 'off') localStorage.setItem(KEY, q);
    else if (q === 'reset') localStorage.removeItem(KEY);
    override = localStorage.getItem(KEY);
  } catch (e) {}
  var on = override === 'on' ? true : override === 'off' ? false : inSeason();

  function countdown(date) {
    var d = date || new Date(), y = d.getFullYear(), DAY = 86400000;
    function daysUntil(t) { return Math.max(0, Math.round((t - new Date(y, d.getMonth(), d.getDate())) / DAY)); }
    if (d.getMonth() === 11 && d.getDate() < 25) {
      var n = daysUntil(new Date(y, 11, 25));
      return n + (n === 1 ? ' day' : ' days') + ' till Christmas 🎄';
    }
    if (d.getMonth() === 11 && d.getDate() === 25) return 'Happy Christmas! 🎄';
    if (d.getMonth() === 0) {
      var left = daysUntil(new Date(y, 0, 6));
      return 'Christmas event ends ' + (left === 0 ? 'today' : 'in ' + left + (left === 1 ? ' day' : ' days'));
    }
    return 'Christmas event is on! 🎄';
  }

  // Resolve christmas.css / the Fisher page relative to this script, wherever it is included from.
  var script = document.currentScript || document.querySelector('script[src*="christmas.js"]');
  var base = null;
  try { if (script && script.src) base = new URL('.', script.src); } catch (e) {}
  function sibling(file) { try { return base ? new URL(file, base).href : file; } catch (e) { return file; } }

  window.CapyXmas = { on: on, inSeason: inSeason, countdown: countdown };
  if (!on) return;
  document.documentElement.classList.add('xmas');

  // Event styles, loaded now so the .xmas accents land with the first paint.
  var css = document.createElement('link');
  css.rel = 'stylesheet'; css.href = sibling('christmas.css?v=2');
  document.head.appendChild(css);

  function banner() {
    var dismissed = null;
    try { dismissed = sessionStorage.getItem('capycoins_xmas_banner'); } catch (e) {}
    if (!dismissed && !document.querySelector('.capy-xmas-banner')) {
      var bar = document.createElement('div');
      bar.className = 'capy-xmas-banner';
      bar.setAttribute('role', 'region');
      bar.setAttribute('aria-label', 'Christmas event');
      var text = document.createElement('span');
      text.textContent = '🎄 Christmas event · ' + countdown() + ' · Xmas loot now drops in Capybara Fisher!';
      bar.appendChild(text);
      if (!/capybara_fisher\.html$/.test(location.pathname)) {
        var a = document.createElement('a');
        a.href = sibling('games/capybara_fisher.html');
        a.textContent = 'Fish for presents 🎁';
        bar.appendChild(a);
      }
      var close = document.createElement('button');
      close.type = 'button'; close.className = 'capy-xmas-close';
      close.setAttribute('aria-label', 'Dismiss Christmas banner'); close.textContent = '×';
      close.addEventListener('click', function () {
        bar.remove();
        try { sessionStorage.setItem('capycoins_xmas_banner', '1'); } catch (e) {}
      });
      bar.appendChild(close);
      document.body.insertBefore(bar, document.body.firstChild);
    }
    document.querySelectorAll('[data-xmas-only]').forEach(function (el) { el.hidden = false; });
  }

  function snow() {
    if (document.querySelector('.capy-xmas-snow')) return;
    var canvas = document.createElement('canvas');
    canvas.className = 'capy-xmas-snow';
    canvas.setAttribute('aria-hidden', 'true');
    document.body.appendChild(canvas);
    var ctx = canvas.getContext('2d'), flakes = [], raf = null;
    var reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    function resize() {
      canvas.width = window.innerWidth; canvas.height = window.innerHeight;
      var count = Math.min(140, Math.max(30, Math.round(window.innerWidth / 12)));
      flakes = Array.from({ length: count }, function () {
        return { x: Math.random() * canvas.width, y: Math.random() * canvas.height,
                 r: 1 + Math.random() * 2.4, s: 0.4 + Math.random() * 1.1, drift: Math.random() * Math.PI * 2 };
      });
    }
    function draw() {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.fillStyle = 'rgba(255,255,255,.85)';
      flakes.forEach(function (f) { ctx.beginPath(); ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2); ctx.fill(); });
    }
    function tick() {
      flakes.forEach(function (f) {
        f.drift += 0.01; f.y += f.s; f.x += Math.sin(f.drift) * 0.4;
        if (f.y > canvas.height + 4) { f.y = -4; f.x = Math.random() * canvas.width; }
      });
      draw();
      raf = window.requestAnimationFrame(tick);
    }
    resize(); draw();
    if (reduced) return;                       // a still snowy page, no motion
    window.addEventListener('resize', function () { resize(); draw(); });
    raf = window.requestAnimationFrame(tick);
    document.addEventListener('visibilitychange', function () {
      if (document.hidden) { if (raf) cancelAnimationFrame(raf); raf = null; }
      else if (!raf) raf = window.requestAnimationFrame(tick);
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', function () { banner(); snow(); });
  else { banner(); snow(); }
})();
