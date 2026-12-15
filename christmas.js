(() => {
  const script = document.currentScript;
  if (!script) return;

  const overrideKey = 'capycoins_xmas_override';
  const START = { month: 11, day: 1 };
  // Inclusive end date; months use JavaScript's zero-based numbering.
  const END = { month: 0, day: 6 };
  const params = new URLSearchParams(location.search);
  const requested = params.get('xmas');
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

  function isInSeason(date) {
    const month = date.getMonth();
    const day = date.getDate();
    return (month === START.month && day >= START.day) ||
      (month === END.month && day <= END.day);
  }

  const api = Object.freeze({
    inSeason(date = new Date()) {
      return isInSeason(date);
    },
    get on() {
      if (override === 'on') return true;
      if (override === 'off') return false;
      return isInSeason(new Date());
    }
  });
  window.CapyXmas = api;
  let previousState = null;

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
    if (document.getElementById('xmas-styles')) return;
    const stylesheet = document.createElement('link');
    stylesheet.id = 'xmas-styles';
    stylesheet.rel = 'stylesheet';
    stylesheet.href = new URL('Xmas_theme.css', script.src).href;
    document.head.appendChild(stylesheet);
  }

  function addSnow() {
    if (document.getElementById('xmas-snow')) return;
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
      flake.style.animationDuration = `${duration}s`;
      flake.style.animationDelay = `${-Math.random() * duration}s`;
      layer.appendChild(flake);
    }

    document.body.appendChild(layer);
  }

  function update() {
    const on = api.on;
    document.documentElement.classList.toggle('xmas', on);
    if (previousState !== on) {
      previousState = on;
      window.dispatchEvent(new CustomEvent('capyxmaschange', { detail: { on } }));
    }
    const banner = document.getElementById('xmas-event-banner');
    if (banner) banner.hidden = !on;

    const existingEvent = document.getElementById('xmas-game-event');
    if (!on) {
      document.getElementById('xmas-snow')?.remove();
      existingEvent?.remove();
      delete document.documentElement.dataset.xmasGame;
      return;
    }

    addStylesheet();
    if (!document.body) {
      document.addEventListener('DOMContentLoaded', update, { once: true });
      return;
    }
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
      document.getElementById('xmas-snow')?.remove();
    } else {
      addSnow();
    }

    const page = location.pathname.split('/').pop();
    const event = gameEvents[page];
    const heading = document.querySelector('h1');
    if (event && heading && !existingEvent) {
      const badge = document.createElement('p');
      badge.id = 'xmas-game-event';
      badge.className = 'xmas-game-event';
      badge.textContent = event;
      heading.insertAdjacentElement('afterend', badge);
      document.documentElement.dataset.xmasGame = page;
    }
  }

  update();
  setInterval(update, 60000);
  addEventListener('focus', update);
  addEventListener('storage', event => {
    if (event.key !== overrideKey) return;
    override = event.newValue === 'on' || event.newValue === 'off' ? event.newValue : null;
    update();
  });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) update();
  });
})();
