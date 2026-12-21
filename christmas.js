(() => {
  'use strict';

  const script = document.currentScript || document.querySelector('script[src*="christmas.js"]');
  if (!script) return;

  const overrideKey = 'capycoins_xmas_override';
  const START = { month: 11, day: 1 };
  const END = { month: 0, day: 6 };
  const requested = new URLSearchParams(location.search).get('xmas');
  let override = null;

  try {
    if (requested === 'reset') {
      localStorage.removeItem(overrideKey);
      const url = new URL(location.href);
      url.searchParams.delete('xmas');
      history.replaceState(null, '', url.href);
    } else if (requested === 'on' || requested === 'off') {
      override = requested;
      localStorage.setItem(overrideKey, requested);
    } else {
      override = localStorage.getItem(overrideKey);
    }
  } catch {
    if (requested === 'on' || requested === 'off') override = requested;
  }

  function isInSeason(date = new Date()) {
    const month = date.getMonth();
    const day = date.getDate();
    return (month === START.month && day >= START.day) ||
      (month === END.month && day <= END.day);
  }

  function countdown(date = new Date()) {
    const year = date.getFullYear();
    const today = new Date(year, date.getMonth(), date.getDate());
    const daysUntil = target => Math.max(0, Math.round((target - today) / 86400000));

    if (date.getMonth() === 11 && date.getDate() < 25) {
      const days = daysUntil(new Date(year, 11, 25));
      return `${days} day${days === 1 ? '' : 's'} till Christmas 🎄`;
    }
    if (date.getMonth() === 11 && date.getDate() === 25) return 'Happy Christmas! 🎄';
    if (date.getMonth() === 0) {
      const days = daysUntil(new Date(year, 0, 6));
      return `Christmas event ends ${days === 0 ? 'today' : `in ${days} day${days === 1 ? '' : 's'}`}`;
    }
    return 'Christmas event is on! 🎄';
  }

  const api = Object.freeze({
    inSeason: isInSeason,
    countdown,
    get on() {
      if (override === 'on') return true;
      if (override === 'off') return false;
      return isInSeason();
    }
  });
  window.CapyXmas = api;

  const scriptBase = new URL('.', script.src);
  const sibling = file => new URL(file, scriptBase).href;
  let previousState = null;
  let stylesheetPromise = null;
  let seasonalUpdatePending = false;

  const gameEvents = {
    'capybara_clicker.html': 'Holiday skin: jingle clicks',
    'capybara_catch.html': 'Holiday skin: snowy fruitfall',
    'capybara_dash.html': 'Holiday skin: winter trail',
    'capybara_fisher.html': 'Holiday skin: frosty fishing',
    'capybara_fruit_merge.html': 'Holiday skin: merry fruit mix',
    'capybara_memory.html': 'Holiday skin: winter memory cards',
    'capybara_spin.html': 'Holiday skin: festive prize wheel',
    'capybara_stack.html': 'Holiday skin: frosty orange tower',
    'capy_crossy_road.html': 'Holiday skin: snowy crossing',
    'whack_a_capy.html': 'Holiday skin: snowday whack'
  };

  function addStylesheet() {
    if (stylesheetPromise) return stylesheetPromise;

    let stylesheet = document.getElementById('xmas-styles');
    if (stylesheet?.dataset.loaded === 'true') return Promise.resolve();
    if (!stylesheet) {
      stylesheet = document.createElement('link');
      stylesheet.id = 'xmas-styles';
      stylesheet.rel = 'stylesheet';
      stylesheet.href = sibling('christmas.css?v=4');
    }

    stylesheetPromise = new Promise((resolve, reject) => {
      stylesheet.addEventListener('load', () => {
        stylesheet.dataset.loaded = 'true';
        resolve();
      }, { once: true });
      stylesheet.addEventListener('error', () => {
        stylesheet.remove();
        stylesheetPromise = null;
        reject(new Error(`Failed to load Christmas stylesheet: ${stylesheet.href}`));
      }, { once: true });
    });

    if (!stylesheet.isConnected) document.head.appendChild(stylesheet);
    return stylesheetPromise;
  }

  function addBanner() {
    let dismissed = null;
    try {
      dismissed = sessionStorage.getItem('capycoins_xmas_banner');
    } catch {}

    if (!dismissed && !document.getElementById('capy-xmas-banner')) {
      const banner = document.createElement('div');
      banner.id = 'capy-xmas-banner';
      banner.className = 'capy-xmas-banner';
      banner.setAttribute('role', 'region');
      banner.setAttribute('aria-label', 'Christmas event');

      const text = document.createElement('span');
      text.textContent = `🎄 Christmas event · ${countdown()} · Xmas loot now drops in Capybara Fisher!`;
      banner.appendChild(text);

      if (!/capybara_fisher\.html$/.test(location.pathname)) {
        const link = document.createElement('a');
        link.href = sibling('games/capybara_fisher.html');
        link.textContent = 'Fish for presents 🎁';
        banner.appendChild(link);
      }

      const close = document.createElement('button');
      close.type = 'button';
      close.className = 'capy-xmas-close';
      close.setAttribute('aria-label', 'Dismiss Christmas banner');
      close.textContent = '×';
      close.addEventListener('click', () => {
        banner.remove();
        try {
          sessionStorage.setItem('capycoins_xmas_banner', '1');
        } catch {}
      });
      banner.appendChild(close);
      document.body.insertBefore(banner, document.body.firstChild);
    }
  }

  function addSnow() {
    if (document.getElementById('xmas-snow')) return;
    const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const layer = document.createElement('div');
    layer.id = 'xmas-snow';
    layer.className = 'xmas-snow';
    layer.setAttribute('aria-hidden', 'true');

    const symbols = ['❄', '❅', '❆'];
    for (let i = 0; i < 90; i++) {
      const flake = document.createElement('span');
      const duration = 8 + Math.random() * 9;
      flake.className = 'xmas-snowflake';
      flake.textContent = symbols[Math.floor(Math.random() * symbols.length)];
      flake.style.left = `${Math.random() * 100}%`;
      flake.style.fontSize = `${14 + Math.random() * 14}px`;
      flake.style.opacity = `${0.82 + Math.random() * 0.18}`;
      flake.style.setProperty('--drift', `${Math.random() * 100 - 50}px`);
      if (reducedMotion) {
        flake.style.top = `${Math.random() * 100}%`;
        flake.style.animation = 'none';
      } else {
        flake.style.animationDuration = `${duration}s`;
        flake.style.animationDelay = `${-Math.random() * duration}s`;
      }
      layer.appendChild(flake);
    }

    document.body.appendChild(layer);
      updateHeaderCutouts();
  }

  function updateHeaderCutouts() {
    const targets = [...document.querySelectorAll(
      'header .logo, header nav a, header nav button, header > a:not(.logo)'
    )];
    for (const layer of [
      document.getElementById('christmasLights'),
      document.getElementById('xmas-snow')
    ]) {
      if (!layer || layer.hidden) continue;

      const bounds = layer.getBoundingClientRect();
      const width = Math.ceil(bounds.width);
      const height = Math.ceil(bounds.height);
      if (!width || !height) continue;

      const cutouts = targets.map(element => {
        const rect = element.getBoundingClientRect();
        const baseLeft = rect.left - bounds.left - 22;
        const baseTop = rect.top - bounds.top - 40;
        const baseRight = rect.right - bounds.left + 22;
        const baseBottom = rect.bottom - bounds.top + 20;
        const centerX = (baseLeft + baseRight) / 2;
        const centerY = (baseTop + baseBottom) / 2;
        const scale = element.matches('header .logo') ? 1.125 : 1.5;
        const left = Math.max(0, centerX - (baseRight - baseLeft) * scale / 2.5);
        const top = Math.max(0, centerY - (baseBottom - baseTop) * scale / 2);
        const right = Math.min(width, centerX + (baseRight - baseLeft) * scale  / 2.5);
        const bottom = Math.min(height, centerY + (baseBottom - baseTop) * scale);
        if (right <= left || bottom <= top) return '';
        return `<rect x="${left}" y="${top}" width="${right - left}" height="${bottom - top}" rx="${10 * scale}"/>`;
      }).join('');

      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><mask id="m"><rect width="100%" height="100%" fill="white"/>${cutouts}</mask><rect width="100%" height="100%" fill="white" mask="url(#m)"/></svg>`;
      const mask = `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
      layer.style.maskImage = mask;
      layer.style.webkitMaskImage = mask;
    }
  }

  function addLights() {
    let lights = document.getElementById('christmasLights');
    if (!lights) {
      lights = document.createElement('div');
      lights.id = 'christmasLights';
      lights.className = 'christmas-lights';
      lights.setAttribute('aria-hidden', 'true');
      document.body.insertBefore(lights, document.body.firstChild);
    }
    lights.hidden = false;
    updateHeaderCutouts();
  }

  function updateGameEvent(on) {
    const existing = document.getElementById('xmas-game-event');
    if (!on) {
      existing?.remove();
      delete document.documentElement.dataset.xmasGame;
      return;
    }

    const page = location.pathname.split('/').pop();
    const event = gameEvents[page];
    const heading = document.querySelector('h1');
    if (event && heading && !existing) {
      const badge = document.createElement('p');
      badge.id = 'xmas-game-event';
      badge.className = 'xmas-game-event';
      badge.textContent = event;
      heading.insertAdjacentElement('afterend', badge);
      document.documentElement.dataset.xmasGame = page;
    }
  }

  function update() {
    const on = api.on;
    document.documentElement.classList.toggle('xmas', on);
    if (previousState !== on) {
      previousState = on;
      window.dispatchEvent(new CustomEvent('capyxmaschange', { detail: { on } }));
    }
    document.querySelectorAll('[data-xmas-only]').forEach(element => {
      element.hidden = !on;
    });

    if (!on) {
      document.getElementById('capy-xmas-banner')?.remove();
      document.getElementById('xmas-snow')?.remove();
      document.querySelectorAll('.christmas-lights').forEach(lights => {
        lights.hidden = true;
      });
      updateGameEvent(false);
      return;
    }

    // Wait until the full page (including main stylesheets) has loaded
    if (document.readyState !== 'complete') {
      window.addEventListener('load', update, { once: true });
      return;
    }

    if (seasonalUpdatePending) return;

    seasonalUpdatePending = true;
    addStylesheet().then(() => {
      seasonalUpdatePending = false;
      if (!api.on) return;
      addBanner();
      addLights();
      addSnow();
      updateGameEvent(true);
      updateHeaderCutouts(); // Run once after both layers are added
    }).catch(error => {
      seasonalUpdatePending = false;
      console.error(error);
    });
  }

  update();
  setInterval(update, 60000);
  addEventListener('focus', update);
  addEventListener('resize', updateHeaderCutouts);
  addEventListener('load', () => {
    document.fonts?.ready.then(updateHeaderCutouts);
  }, { once: true });
  addEventListener('storage', event => {
    if (event.key !== overrideKey) return;
    override = event.newValue === 'on' || event.newValue === 'off' ? event.newValue : null;
    update();
  });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) update();
  });
})();
