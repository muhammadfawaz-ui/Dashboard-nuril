/**
 * settings.js
 * Manages Supabase Project URL & Publishable/Anon Key in localStorage,
 * validates input, and runs live HTTP GET connection tests against /rest/v1/penyiraman.
 */
(function (global) {
  'use strict';

  const STORAGE_KEY = 'esp32_penyiraman_supabase_config';

  class SettingsController {
    constructor(options) {
      this.onActivateLive =
        options && typeof options.onActivateLive === 'function'
          ? options.onActivateLive
          : function () {};

      this.feedbackTimer = null;
      this._cacheElements();
      this._loadFromStorage();
      this._updateEndpointPreview();
      this._bindEvents();
    }

    _cacheElements() {
      this.form = document.getElementById('supabaseSettingsForm');
      this.urlInput = document.getElementById('supabaseUrlInput');
      this.keyInput = document.getElementById('supabaseKeyInput');
      this.endpointPreview = document.getElementById('resolvedEndpointPreview');
      this.connStatusPill = document.getElementById('settingsConnStatus');
      this.toggleBtn = document.getElementById('toggleKeyVisibilityBtn');
      this.eyeShow = document.getElementById('eyeIconShow');
      this.eyeHide = document.getElementById('eyeIconHide');
      this.testBtn = document.getElementById('testConnectionBtn');
      this.copyBtn = document.getElementById('copyConfigBtn');
      this.resetBtn = document.getElementById('resetConfigBtn');
      this.feedbackEl = document.getElementById('settingsFeedback');
      this.connectLiveBox = document.getElementById('connectLiveBox');
      this.switchToLiveBtn = document.getElementById('switchToLiveDashboardBtn');
    }

    _bindEvents() {
      if (this.urlInput) {
        this.urlInput.addEventListener('input', () => this._updateEndpointPreview());
      }

      if (this.toggleBtn) {
        this.toggleBtn.addEventListener('click', () => this.toggleKeyVisibility());
      }

      if (this.form) {
        this.form.addEventListener('submit', (e) => {
          e.preventDefault();
          this.saveAndTestConfiguration();
        });
      }

      if (this.testBtn) {
        this.testBtn.addEventListener('click', () => this.runConnectionTest(false));
      }

      if (this.copyBtn) {
        this.copyBtn.addEventListener('click', () => this.copyConfiguration());
      }

      if (this.resetBtn) {
        this.resetBtn.addEventListener('click', () => this.resetConfiguration());
      }

      if (this.switchToLiveBtn) {
        this.switchToLiveBtn.addEventListener('click', () => this.onActivateLive());
      }
    }

    _defaultUrl() {
      return global.SupabaseClient
        ? global.SupabaseClient.DEFAULT_REST_ENDPOINT
        : 'https://plnkcrijuyjzsouacurf.supabase.co/rest/v1/penyiraman';
    }

    _defaultKey() {
      return global.SupabaseClient ? global.SupabaseClient.DEFAULT_PUBLISHABLE_KEY : '';
    }

    _loadFromStorage() {
      if (this.urlInput && !this.urlInput.value) {
        this.urlInput.value = this._defaultUrl();
      }
      if (this.keyInput && !this.keyInput.value) {
        this.keyInput.value = this._defaultKey();
      }

      try {
        const raw = global.localStorage.getItem(STORAGE_KEY);
        if (!raw) return;
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') {
          if (typeof parsed.projectUrl === 'string' && parsed.projectUrl.trim() && this.urlInput) {
            this.urlInput.value = parsed.projectUrl;
          }
          if (typeof parsed.publishableKey === 'string' && parsed.publishableKey.trim() && this.keyInput) {
            this.keyInput.value = parsed.publishableKey;
          }
        }
      } catch (err) {
        // Ignore malformed localStorage data gracefully
      }
    }

    _updateEndpointPreview() {
      if (!this.endpointPreview || !this.urlInput || !global.SupabaseClient) return;
      const normalized = global.SupabaseClient.normalizeSupabaseUrls(this.urlInput.value);
      this.endpointPreview.textContent = normalized.restEndpoint || '-';
    }

    _setConnPill(state, text) {
      if (!this.connStatusPill) return;
      this.connStatusPill.className = `conn-pill is-${state}`;
      this.connStatusPill.textContent = text;
    }

    toggleKeyVisibility() {
      if (!this.keyInput) return;
      const isHidden = this.keyInput.type === 'password';
      this.keyInput.type = isHidden ? 'text' : 'password';

      if (this.eyeShow && this.eyeHide) {
        this.eyeShow.hidden = isHidden;
        this.eyeHide.hidden = !isHidden;
      }

      this.toggleBtn.setAttribute('aria-pressed', String(isHidden));
    }

    async saveAndTestConfiguration() {
      const rawUrl = this.urlInput ? this.urlInput.value : '';
      const rawKey = this.keyInput ? this.keyInput.value : '';

      const check = global.SupabaseClient.validateCredentials(rawUrl, rawKey);
      if (!check.valid) {
        this._setConnPill('error', 'Konfigurasi Tidak Valid');
        if (this.connectLiveBox) this.connectLiveBox.hidden = true;
        this._showFeedback(check.reason, 'warning');
        return;
      }

      // Normalize URL input cleanly in the UI
      if (this.urlInput) {
        this.urlInput.value = check.projectUrl;
        this._updateEndpointPreview();
      }

      const payload = {
        projectUrl: check.projectUrl,
        restEndpoint: check.restEndpoint,
        publishableKey: check.publishableKey,
        table: 'penyiraman',
        updatedAt: new Date().toISOString()
      };

      try {
        global.localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
      } catch (err) {
        this._showFeedback('Gagal menyimpan konfigurasi ke localStorage browser.', 'warning');
        return;
      }

      await this.runConnectionTest(true);
    }

    async runConnectionTest(afterSave) {
      const rawUrl = this.urlInput ? this.urlInput.value : '';
      const rawKey = this.keyInput ? this.keyInput.value : '';

      this._setConnPill('testing', 'Menguji Koneksi...');
      if (this.connectLiveBox) this.connectLiveBox.hidden = true;

      const result = await global.SupabaseClient.testConnection(rawUrl, rawKey);

      if (result.ok) {
        this._setConnPill('connected', `Terhubung (HTTP ${result.status || 200})`);
        if (this.connectLiveBox) this.connectLiveBox.hidden = false;
        const prefix = afterSave ? 'Konfigurasi tersimpan di localStorage. ' : '';
        this._showFeedback(`${prefix}${result.message}`, 'success');
      } else {
        this._setConnPill('error', result.status ? `Gagal (HTTP ${result.status})` : 'Gagal Terhubung');
        if (this.connectLiveBox) this.connectLiveBox.hidden = true;
        this._showFeedback(result.message, 'warning');
      }
    }

    async copyConfiguration() {
      const rawUrl = this.urlInput ? this.urlInput.value : '';
      const rawKey = (this.keyInput ? this.keyInput.value : '').trim();
      const norm = global.SupabaseClient.normalizeSupabaseUrls(rawUrl);

      if (!norm.projectUrl && !rawKey) {
        this._showFeedback('Belum ada konfigurasi yang dapat disalin.', 'warning');
        return;
      }

      const textToCopy = JSON.stringify(
        {
          projectUrl: norm.projectUrl,
          restEndpoint: norm.restEndpoint,
          supabasePublishableKey: rawKey,
          table: 'penyiraman'
        },
        null,
        2
      );

      let copied = false;
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        try {
          await navigator.clipboard.writeText(textToCopy);
          copied = true;
        } catch (err) {
          copied = false;
        }
      }

      if (!copied) {
        try {
          const temp = document.createElement('textarea');
          temp.value = textToCopy;
          temp.setAttribute('readonly', '');
          temp.style.position = 'absolute';
          temp.style.left = '-9999px';
          document.body.appendChild(temp);
          temp.select();
          copied = document.execCommand('copy');
          document.body.removeChild(temp);
        } catch (err) {
          copied = false;
        }
      }

      if (copied) {
        this._showFeedback('Konfigurasi berhasil disalin ke clipboard.', 'info');
      } else {
        this._showFeedback('Browser memblokir akses clipboard otomatis. Silakan salin manual.', 'warning');
      }
    }

    resetConfiguration() {
      if (this.urlInput) this.urlInput.value = this._defaultUrl();
      if (this.keyInput) {
        this.keyInput.value = this._defaultKey();
        this.keyInput.type = 'password';
      }
      if (this.eyeShow && this.eyeHide) {
        this.eyeShow.hidden = false;
        this.eyeHide.hidden = true;
      }
      this._updateEndpointPreview();
      this._setConnPill('idle', 'Belum Diuji');
      if (this.connectLiveBox) this.connectLiveBox.hidden = true;

      try {
        global.localStorage.removeItem(STORAGE_KEY);
      } catch (err) {
        // Ignore storage error
      }

      this._showFeedback(
        'API Key dan penyimpanan lokal telah direset. Project URL dikembalikan ke default.',
        'info'
      );
    }

    _showFeedback(message, variant) {
      if (!this.feedbackEl) return;
      if (this.feedbackTimer) clearTimeout(this.feedbackTimer);

      this.feedbackEl.textContent = message;
      this.feedbackEl.className = `feedback-banner is-visible is-${variant}`;

      this.feedbackTimer = setTimeout(() => {
        this.feedbackEl.classList.remove('is-visible');
      }, 7000);
    }
  }

  global.SettingsController = SettingsController;
})(window);
