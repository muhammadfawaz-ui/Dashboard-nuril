/**
 * app.js
 * Application entry point & two-page navigation controller (Dashboard | Settings).
 */
(function (global) {
  'use strict';

  function initApp() {
    const navButtons = Array.from(document.querySelectorAll('[data-nav]'));
    const brandLink = document.getElementById('brandLink');
    const views = {
      dashboard: document.getElementById('view-dashboard'),
      settings: document.getElementById('view-settings')
    };

    let dashboard = null;

    function switchView(targetView, updateHash) {
      const viewKey = targetView === 'settings' ? 'settings' : 'dashboard';

      Object.keys(views).forEach((key) => {
        if (views[key]) {
          views[key].classList.toggle('is-active', key === viewKey);
        }
      });

      navButtons.forEach((btn) => {
        const isMatch = btn.getAttribute('data-nav') === viewKey;
        btn.classList.toggle('is-active', isMatch);
        if (isMatch) {
          btn.setAttribute('aria-current', 'page');
        } else {
          btn.removeAttribute('aria-current');
        }
      });

      if (updateHash) {
        try {
          history.replaceState(null, '', `#${viewKey}`);
        } catch (err) {
          global.location.hash = viewKey;
        }
      }

      if (viewKey === 'dashboard' && dashboard) {
        dashboard.fetchLiveNow();
        requestAnimationFrame(() => dashboard.refreshChartLayout());
      }
    }

    dashboard = new global.DashboardController({
      onOpenSettings: () => switchView('settings', true)
    });

    new global.SettingsController({
      onActivateLive: () => {
        switchView('dashboard', true);
      }
    });

    navButtons.forEach((btn) => {
      btn.addEventListener('click', () => {
        switchView(btn.getAttribute('data-nav'), true);
      });
    });

    if (brandLink) {
      brandLink.addEventListener('click', (e) => {
        e.preventDefault();
        switchView('dashboard', true);
      });
    }

    const initialHash = (global.location.hash || '').replace('#', '');
    if (initialHash === 'settings') {
      switchView('settings', false);
    } else {
      switchView('dashboard', false);
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initApp);
  } else {
    initApp();
  }
})(window);
