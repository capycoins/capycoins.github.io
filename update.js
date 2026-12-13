(() => {
  const VERSION_URL = 'https://raw.githubusercontent.com/capycoins/capycoins.github.io/main/version.txt';
  const RELEASE_URL = 'https://github.com/capycoins/app/releases/latest';
  const VERSION_RE = /^\d+\.\d+\.\d+$/;
  const versionLabel = document.getElementById('version');
  const updateButton = document.getElementById('updateButton');
  const updateStatus = document.getElementById('updateStatus');

  function parseVersion(version) {
    if (!VERSION_RE.test(version)) return null;
    return version.split('.').map(Number);
  }

  function isNewer(latest, installed) {
    const latestParts = parseVersion(latest);
    const installedParts = parseVersion(installed);
    if (!latestParts || !installedParts) return false;
    for (let i = 0; i < latestParts.length; i++) {
      if (latestParts[i] !== installedParts[i]) return latestParts[i] > installedParts[i];
    }
    return false;
  }

  function createUpdateDialog(installedVersion, latestVersion) {
    const dialog = document.createElement('dialog');
    dialog.className = 'capy-update-dialog';
    dialog.setAttribute('aria-labelledby', 'capyUpdateTitle');
    dialog.innerHTML = `
      <div class="capy-update-card">
        <div class="capy-update-icon" aria-hidden="true">🍊</div>
        <h2 id="capyUpdateTitle">A fresh update is ready!</h2>
        <p>You’re using v${installedVersion}. Capycoins v${latestVersion} is waiting for you.</p>
        <span class="capy-update-version">New version · v${latestVersion}</span>
        <p class="capy-update-status" role="status" aria-live="polite"></p>
        <div class="capy-update-actions">
          <button type="button" class="capy-update-later">Maybe later</button>
          <button type="button" class="capy-update-install">Update</button>
          <a href="${RELEASE_URL}" target="_blank" rel="noopener noreferrer">Release page</a>
        </div>
      </div>`;
    document.body.appendChild(dialog);
    dialog.querySelector('.capy-update-later').addEventListener('click', () => dialog.close());
    dialog.querySelector('.capy-update-install').addEventListener('click', event => {
      requestUpdate(event.currentTarget, dialog.querySelector('.capy-update-status'));
    });
    dialog.addEventListener('click', event => {
      if (event.target === dialog) dialog.close();
    });
    dialog.showModal();
  }

  async function requestUpdate(button, status) {
    const invoke = window.__TAURI__ && window.__TAURI__.core && window.__TAURI__.core.invoke;
    if (typeof invoke !== 'function') {
      status.textContent = 'Manual updates are available in the desktop app.';
      return;
    }

    const originalText = button.textContent;
    button.disabled = true;
    button.textContent = 'Checking...';
    status.textContent = 'Checking for updates...';
    try {
      const installedVersion = window.__TAURI__.app && typeof window.__TAURI__.app.getVersion === 'function'
        ? await window.__TAURI__.app.getVersion()
        : null;
      const updateVersion = await invoke('check_and_install_update');
      if (updateVersion) {
        status.textContent = `Installing v${updateVersion}. Capycoins will restart when ready.`;
      } else {
        status.textContent = installedVersion
          ? `You’re up to date (v${installedVersion}).`
          : 'You’re up to date.';
      }
    } catch (error) {
      console.error('Could not install Capycoins update:', error);
      const message = error && error.message ? error.message : String(error);
      if (/command .*not found/i.test(message)) {
        status.textContent = 'This desktop build does not support one-click updates yet. Install a newer version to use this button.';
        const releaseLink = document.createElement('a');
        releaseLink.href = RELEASE_URL;
        releaseLink.target = '_blank';
        releaseLink.rel = 'noopener noreferrer';
        releaseLink.textContent = 'Open releases';
        status.append(' ', releaseLink);
      } else {
        status.textContent = 'Update failed: ' + message;
      }
    } finally {
      button.disabled = false;
      button.textContent = originalText;
    }
  }

  if (updateButton && updateStatus) {
    updateButton.addEventListener('click', () => requestUpdate(updateButton, updateStatus));
  }

  async function checkForUpdate() {
    try {
      const response = await fetch(VERSION_URL, { cache: 'no-store' });
      if (!response.ok) throw new Error('HTTP ' + response.status);
      const latestVersion = (await response.text()).trim();
      if (!parseVersion(latestVersion)) throw new Error('version.txt did not contain a valid version number');
      if (versionLabel) versionLabel.textContent = 'v' + latestVersion;

      const appApi = window.__TAURI__ && window.__TAURI__.app;
      if (!appApi || typeof appApi.getVersion !== 'function') return;
      const installedVersion = await appApi.getVersion();
      if (isNewer(latestVersion, installedVersion)) {
        createUpdateDialog(installedVersion, latestVersion);
      }
    } catch (error) {
      console.error('Could not check for Capycoins updates:', error);
      if (versionLabel) versionLabel.textContent = 'Version unavailable';
    }
  }

  checkForUpdate();
})();
