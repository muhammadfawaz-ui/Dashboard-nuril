/**
 * dashboard.js
 * Live Supabase Dashboard Controller for ESP32 Soil Moisture & Pump Monitoring.
 * Strictly adheres to the two ESP32 fields: `nilai_kelembaban` (0-4095) and `status_pompa` (NYALA | MATI).
 */
(function (global) {
  'use strict';

  const THRESHOLD_ADC = 2500;
  const ADC_MAX = 4095;
  const POLL_INTERVAL_MS = 5000; // ESP32 mengirim ke Supabase setiap 5 detik
  const STORAGE_KEY = 'esp32_penyiraman_supabase_config';

  const RANGE_CONFIG = {
    '1h': { durationMs: 60 * 60 * 1000 },
    '6h': { durationMs: 6 * 60 * 60 * 1000 },
    '12h': { durationMs: 12 * 60 * 60 * 1000 },
    '24h': { durationMs: 24 * 60 * 60 * 1000 }
  };

  function formatClock(timestamp) {
    return new Date(timestamp).toLocaleTimeString('id-ID', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit'
    });
  }

  function formatHistoryTime(timestamp) {
    const date = new Date(timestamp);
    const now = new Date();
    const isToday = date.toDateString() === now.toDateString();
    const timePart = date.toLocaleTimeString('id-ID', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit'
    });
    return isToday ? `Hari ini, ${timePart}` : `${date.toLocaleDateString('id-ID')} ${timePart}`;
  }

  class DashboardController {
    constructor(options) {
      this.onOpenSettings =
        options && typeof options.onOpenSettings === 'function'
          ? options.onOpenSettings
          : function () {};

      this.currentRange = '1h';
      this.livePointsAll = [];
      this.livePumpHistory = [];
      this.liveCurrentReading = null;
      this.liveState = 'connecting'; // 'connecting' | 'connected' | 'error'
      this.liveMessage = '';

      this.timerId = null;
      this.chart = null;

      this._cacheElements();
      this._initChart();
      this._bindEvents();
      this.startLivePolling();
    }

    _cacheElements() {
      this.els = {
        connectionChip: document.getElementById('connectionChip'),
        connectionDot: document.getElementById('connectionDot'),
        connectionStatusText: document.getElementById('connectionStatusText'),
        lastUpdateTime: document.getElementById('lastUpdateTime'),

        openSettingsShortcutBtn: document.getElementById('openSettingsShortcutBtn'),
        manualRefreshBtn: document.getElementById('manualRefreshBtn'),

        heroPumpBadge: document.getElementById('heroPumpBadge'),
        heroPumpBadgeText: document.getElementById('heroPumpBadgeText'),
        heroHeadline: document.getElementById('heroHeadline'),
        heroSubcopy: document.getElementById('heroSubcopy'),
        heroEndpointDisplay: document.getElementById('heroEndpointDisplay'),

        plantStage: document.getElementById('plantStage'),
        plantCaptionState: document.getElementById('plantCaptionState'),
        plantCaptionAdc: document.getElementById('plantCaptionAdc'),

        adcValueDisplay: document.getElementById('adcValueDisplay'),
        adcDeltaText: document.getElementById('adcDeltaText'),

        soilStatusCard: document.getElementById('soilStatusCard'),
        soilStatusText: document.getElementById('soilStatusText'),
        soilStatusPill: document.getElementById('soilStatusPill'),

        pumpStatusCard: document.getElementById('pumpStatusCard'),
        pumpStatusText: document.getElementById('pumpStatusText'),
        pumpStatusPill: document.getElementById('pumpStatusPill'),

        scalePointer: document.getElementById('scalePointer'),
        scalePointerValue: document.getElementById('scalePointerValue'),
        scaleMarkerDot: document.getElementById('scaleMarkerDot'),
        zoneWetBox: document.getElementById('zoneWetBox'),
        zoneDryBox: document.getElementById('zoneDryBox'),

        pumpHistoryList: document.getElementById('pumpHistoryList'),
        historyCountBadge: document.getElementById('historyCountBadge'),

        rangeButtons: Array.from(document.querySelectorAll('[data-range]'))
      };
    }

    _extractTransitions(points) {
      const transitions = [];
      let prevStatus = null;

      for (let i = 0; i < points.length; i += 1) {
        const pt = points[i];
        if (pt.status_pompa !== prevStatus) {
          transitions.unshift({
            timestamp: pt.timestamp,
            nilai_kelembaban: pt.nilai_kelembaban,
            status_pompa: pt.status_pompa
          });
          prevStatus = pt.status_pompa;
        }
      }

      return transitions.slice(0, 16);
    }

    _initChart() {
      const canvas = document.getElementById('moistureChart');
      const stage = document.getElementById('chartStage');
      if (!canvas || !stage || !global.MoistureLineChart) return;

      this.chart = new global.MoistureLineChart({
        canvas,
        stage,
        tooltip: document.getElementById('chartTooltip'),
        tooltipTime: document.getElementById('tooltipTime'),
        tooltipVal: document.getElementById('tooltipVal'),
        tooltipPump: document.getElementById('tooltipPump')
      });
    }

    _bindEvents() {
      this.els.rangeButtons.forEach((btn) => {
        btn.addEventListener('click', () => {
          const range = btn.getAttribute('data-range');
          if (!range || !RANGE_CONFIG[range]) return;
          this.currentRange = range;

          this.els.rangeButtons.forEach((b) => {
            b.classList.toggle('is-active', b === btn);
          });

          this._renderChart();
        });
      });

      if (this.els.openSettingsShortcutBtn) {
        this.els.openSettingsShortcutBtn.addEventListener('click', () => this.onOpenSettings());
      }

      if (this.els.manualRefreshBtn) {
        this.els.manualRefreshBtn.addEventListener('click', () => this.fetchLiveNow());
      }
    }

    _readSupabaseConfig() {
      const defaultUrl = global.SupabaseClient
        ? global.SupabaseClient.DEFAULT_REST_ENDPOINT
        : 'https://plnkcrijuyjzsouacurf.supabase.co/rest/v1/penyiraman';
      const defaultKey = global.SupabaseClient ? global.SupabaseClient.DEFAULT_PUBLISHABLE_KEY : '';
      try {
        const raw = global.localStorage.getItem(STORAGE_KEY);
        if (!raw) {
          return { projectUrl: defaultUrl, publishableKey: defaultKey };
        }
        const parsed = JSON.parse(raw);
        return {
          projectUrl: (parsed && parsed.projectUrl) || defaultUrl,
          publishableKey: (parsed && parsed.publishableKey) || defaultKey
        };
      } catch (err) {
        return { projectUrl: defaultUrl, publishableKey: defaultKey };
      }
    }

    startLivePolling() {
      if (this.timerId) {
        clearInterval(this.timerId);
        this.timerId = null;
      }

      this.liveState = 'connecting';
      this.liveMessage = 'Menghubungkan ke Supabase REST API...';
      this.render();
      this.fetchLiveNow();

      this.timerId = setInterval(() => {
        this.fetchLiveNow();
      }, POLL_INTERVAL_MS);
    }

    async fetchLiveNow() {
      if (!global.SupabaseClient) return;
      const cfg = this._readSupabaseConfig();
      const normalized = global.SupabaseClient.normalizeSupabaseUrls(cfg.projectUrl);

      if (this.els.heroEndpointDisplay) {
        this.els.heroEndpointDisplay.textContent =
          normalized.restEndpoint || 'https://plnkcrijuyjzsouacurf.supabase.co/rest/v1/penyiraman';
      }

      const res = await global.SupabaseClient.fetchTelemetry(
        cfg.projectUrl,
        cfg.publishableKey,
        150
      );

      if (!res.ok) {
        this.liveState = 'error';
        this.liveMessage = res.message || 'Gagal membaca data dari Supabase.';
        this.livePointsAll = [];
        this.livePumpHistory = [];
        this.liveCurrentReading = null;
        this.render();
        return;
      }

      this.liveState = 'connected';
      this.livePointsAll = res.points;

      if (res.points.length === 0) {
        this.liveCurrentReading = null;
        this.livePumpHistory = [];
        this.liveMessage =
          'Terhubung ke tabel penyiraman (HTTP 200), namun belum ada baris data dari ESP32.';
      } else {
        this.liveCurrentReading = res.points[res.points.length - 1];
        this.livePumpHistory = this._extractTransitions(res.points);
        this.liveMessage = '';
      }

      this.render();
    }

    _renderConnectionChrome() {
      if (this.liveState === 'connected') {
        this.els.connectionChip.className = 'status-chip status-chip--device is-live';
        this.els.connectionDot.className = 'pulse-dot';
        this.els.connectionStatusText.textContent = 'Supabase Terhubung';
        if (this.els.openSettingsShortcutBtn) this.els.openSettingsShortcutBtn.hidden = true;
      } else if (this.liveState === 'connecting') {
        this.els.connectionChip.className = 'status-chip status-chip--device';
        this.els.connectionDot.className = 'pulse-dot';
        this.els.connectionStatusText.textContent = 'Menghubungkan Supabase...';
        if (this.els.openSettingsShortcutBtn) this.els.openSettingsShortcutBtn.hidden = true;
      } else {
        this.els.connectionChip.className = 'status-chip status-chip--device is-error';
        this.els.connectionDot.className = 'pulse-dot is-error';
        this.els.connectionStatusText.textContent = 'Supabase Belum Terhubung';
        if (this.els.openSettingsShortcutBtn) this.els.openSettingsShortcutBtn.hidden = false;
      }
    }

    render() {
      this._renderConnectionChrome();

      const activeReading = this.liveCurrentReading;

      if (!activeReading) {
        this._renderEmptyState();
        this._renderChart();
        this._renderHistory();
        return;
      }

      const { nilai_kelembaban: adc, status_pompa: pumpStatus, timestamp } = activeReading;
      const isDry = adc > THRESHOLD_ADC;
      const isPumpOn = pumpStatus === 'NYALA';

      this.els.lastUpdateTime.textContent = formatClock(timestamp);

      // Hero Section & Dynamic Plant Illustration
      this.els.plantStage.classList.toggle('is-watering', isPumpOn);
      this.els.heroPumpBadge.classList.toggle('is-on', isPumpOn);
      this.els.heroPumpBadge.classList.toggle('is-off', !isPumpOn);
      this.els.heroPumpBadgeText.textContent = `Pompa: ${pumpStatus}`;
      this.els.plantCaptionAdc.textContent = `ADC: ${adc}`;

      if (isPumpOn) {
        this.els.heroHeadline.textContent =
          'Tanah Terdeteksi Kering — Pompa Aktif Menyiram Tanaman';
        this.els.heroSubcopy.textContent =
          `Nilai sensor (${adc} ADC) melebihi ambang batas 2500. Relay menyalakan pompa air (NYALA) hingga tanah kembali lembap.`;
        this.els.plantCaptionState.textContent = 'Sedang Disiram (Pompa NYALA)';
      } else {
        this.els.heroHeadline.textContent =
          'Kondisi Tanah Relatif Basah — Pompa dalam Keadaan Siaga';
        this.els.heroSubcopy.textContent =
          `Nilai sensor (${adc} ADC) berada pada batas aman <= 2500. Relay memutus aliran pompa (MATI) secara otomatis.`;
        this.els.plantCaptionState.textContent = 'Tanaman Kondisi Normal (Pompa MATI)';
      }

      // Summary Cards
      this.els.adcValueDisplay.textContent = String(adc);
      const diff = adc - THRESHOLD_ADC;
      this.els.adcDeltaText.textContent =
        diff > 0 ? `+${diff} di atas batas 2500` : `${Math.abs(diff)} di bawah batas 2500`;

      this.els.soilStatusCard.classList.toggle('is-dry', isDry);
      this.els.soilStatusCard.classList.toggle('is-wet', !isDry);
      this.els.soilStatusText.textContent = isDry ? 'Tanah Kering' : 'Tanah Basah';
      this.els.soilStatusPill.textContent = isDry
        ? 'Perlu Penyiraman (> 2500)'
        : 'Relatif Basah (<= 2500)';

      this.els.pumpStatusCard.classList.toggle('is-on', isPumpOn);
      this.els.pumpStatusCard.classList.toggle('is-off', !isPumpOn);
      this.els.pumpStatusText.textContent = pumpStatus;
      this.els.pumpStatusPill.textContent = isPumpOn ? 'Relay Aktif (Mengalir)' : 'Relay Nonaktif';

      // Threshold Scale Marker (0 - 4095)
      const pct = Math.min(98, Math.max(2, (adc / ADC_MAX) * 100));
      this.els.scalePointer.style.left = `${pct.toFixed(2)}%`;
      this.els.scaleMarkerDot.style.left = `${pct.toFixed(2)}%`;
      this.els.scalePointerValue.textContent = String(adc);

      this.els.zoneWetBox.classList.toggle('is-active-wet', !isDry);
      this.els.zoneDryBox.classList.toggle('is-active-dry', isDry);

      this._renderChart();
      this._renderHistory();
    }

    _renderEmptyState() {
      this.els.lastUpdateTime.textContent = '--:--:--';
      this.els.plantStage.classList.remove('is-watering');
      this.els.heroPumpBadge.classList.remove('is-on');
      this.els.heroPumpBadge.classList.add('is-off');
      this.els.heroPumpBadgeText.textContent = 'Pompa: --';
      this.els.plantCaptionAdc.textContent = 'ADC: --';

      if (this.liveState === 'error') {
        this.els.heroHeadline.textContent = 'Menunggu Koneksi Supabase yang Valid';
        this.els.heroSubcopy.textContent =
          this.liveMessage ||
          'Silakan lengkapi Publishable / Anon Key pada halaman Settings untuk mulai membaca tabel penyiraman.';
        this.els.plantCaptionState.textContent = 'Koneksi Supabase Belum Aktif';
      } else if (this.liveState === 'connecting') {
        this.els.heroHeadline.textContent = 'Menghubungkan ke Database Supabase...';
        this.els.heroSubcopy.textContent = 'Mengambil data terbaru dari tabel penyiraman.';
        this.els.plantCaptionState.textContent = 'Sinkronisasi Data...';
      } else {
        this.els.heroHeadline.textContent = 'Tabel penyiraman Masih Kosong';
        this.els.heroSubcopy.textContent =
          'Koneksi ke Supabase berhasil, namun belum ada data yang dikirim oleh perangkat ESP32.';
        this.els.plantCaptionState.textContent = 'Menunggu Data ESP32';
      }

      this.els.adcValueDisplay.textContent = '--';
      this.els.adcDeltaText.textContent = 'Ambang batas: 2500';

      this.els.soilStatusCard.classList.remove('is-dry');
      this.els.soilStatusCard.classList.add('is-wet');
      this.els.soilStatusText.textContent = '--';
      this.els.soilStatusPill.textContent = 'Menunggu data sensor';

      this.els.pumpStatusCard.classList.remove('is-on');
      this.els.pumpStatusCard.classList.add('is-off');
      this.els.pumpStatusText.textContent = '--';
      this.els.pumpStatusPill.textContent = 'Menunggu data sensor';

      this.els.scalePointer.style.left = '61.05%';
      this.els.scaleMarkerDot.style.left = '61.05%';
      this.els.scalePointerValue.textContent = '--';
      this.els.zoneWetBox.classList.remove('is-active-wet');
      this.els.zoneDryBox.classList.remove('is-active-dry');
    }

    _getFilteredLiveSeries() {
      if (!this.livePointsAll.length) return [];
      const cfg = RANGE_CONFIG[this.currentRange];
      if (!cfg) return this.livePointsAll;

      const cutoff = Date.now() - cfg.durationMs;
      const inRange = this.livePointsAll.filter((pt) => pt.timestamp >= cutoff);
      return inRange.length > 0 ? inRange : this.livePointsAll;
    }

    _renderChart() {
      if (!this.chart) return;
      this.chart.setData(this._getFilteredLiveSeries(), this.currentRange);
    }

    _renderHistory() {
      const listEl = this.els.pumpHistoryList;
      if (!listEl) return;

      const history = this.livePumpHistory;
      this.els.historyCountBadge.textContent = `${history.length} log`;

      if (history.length === 0) {
        listEl.innerHTML = '';
        const emptyLi = document.createElement('li');
        emptyLi.className = 'history-item';
        emptyLi.textContent = 'Belum ada riwayat perubahan status pompa dari Supabase.';
        listEl.appendChild(emptyLi);
        return;
      }

      const fragment = document.createDocumentFragment();
      history.forEach((item) => {
        const isOn = item.status_pompa === 'NYALA';
        const li = document.createElement('li');
        li.className = 'history-item';

        const left = document.createElement('div');
        left.className = 'history-left';

        const dot = document.createElement('span');
        dot.className = `history-dot ${isOn ? 'history-dot--on' : 'history-dot--off'}`;
        dot.setAttribute('aria-hidden', 'true');

        const meta = document.createElement('div');
        meta.className = 'history-meta';

        const statusEl = document.createElement('span');
        statusEl.className = 'history-status-text';
        statusEl.textContent = `Pompa ${item.status_pompa}`;

        const timeEl = document.createElement('span');
        timeEl.className = 'history-time mono';
        timeEl.textContent = formatHistoryTime(item.timestamp);

        meta.appendChild(statusEl);
        meta.appendChild(timeEl);
        left.appendChild(dot);
        left.appendChild(meta);

        const right = document.createElement('div');
        right.style.display = 'flex';
        right.style.alignItems = 'center';
        right.style.gap = '0.45rem';

        const adcTag = document.createElement('span');
        adcTag.className = 'history-adc mono';
        adcTag.textContent = `${item.nilai_kelembaban} ADC`;

        const pill = document.createElement('span');
        pill.className = `status-pill ${isOn ? 'status-pill--on' : 'status-pill--off'}`;
        pill.textContent = item.status_pompa;

        right.appendChild(adcTag);
        right.appendChild(pill);

        li.appendChild(left);
        li.appendChild(right);
        fragment.appendChild(li);
      });

      listEl.innerHTML = '';
      listEl.appendChild(fragment);
    }

    refreshChartLayout() {
      if (this.chart) {
        this.chart.draw();
      }
    }
  }

  global.DashboardController = DashboardController;
})(window);
