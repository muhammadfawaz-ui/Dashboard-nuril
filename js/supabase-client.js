/**
 * supabase-client.js
 * Lightweight REST client for reading ESP32 telemetry from Supabase table `penyiraman`.
 * Supports both base Project URL and full `/rest/v1/penyiraman` endpoint input.
 */
(function (global) {
  'use strict';

  const DEFAULT_PROJECT_URL = 'https://plnkcrijuyjzsouacurf.supabase.co';
  const DEFAULT_REST_ENDPOINT = `${DEFAULT_PROJECT_URL}/rest/v1/penyiraman`;
  const DEFAULT_PUBLISHABLE_KEY = 'sb_publishable_CGxe3SDpJ0B0m5gEHIn0KA_KL6cXo8y';
  const TABLE_NAME = 'penyiraman';
  const THRESHOLD_ADC = 2500;

  /**
   * Normalizes user-supplied URL (whether base project URL or full /rest/v1/penyiraman URL)
   * into { projectUrl, restEndpoint }.
   */
  function normalizeSupabaseUrls(rawUrl) {
    const trimmed = String(rawUrl || '').trim().replace(/\/+$/, '');
    if (!trimmed) {
      return { projectUrl: '', restEndpoint: '' };
    }

    const restMatch = trimmed.match(/^(https:\/\/[^/]+)\/rest\/v1\/([^/?#]+)/i);
    if (restMatch) {
      return {
        projectUrl: restMatch[1],
        restEndpoint: `${restMatch[1]}/rest/v1/${restMatch[2]}`
      };
    }

    const baseMatch = trimmed.match(/^(https:\/\/[^/]+)/i);
    if (baseMatch) {
      return {
        projectUrl: baseMatch[1],
        restEndpoint: `${baseMatch[1]}/rest/v1/${TABLE_NAME}`
      };
    }

    return { projectUrl: trimmed, restEndpoint: `${trimmed}/rest/v1/${TABLE_NAME}` };
  }

  function validateCredentials(rawUrl, rawKey) {
    const { projectUrl, restEndpoint } = normalizeSupabaseUrls(rawUrl);
    const key = String(rawKey || '').trim();

    if (!projectUrl) {
      return { valid: false, reason: 'Supabase Project URL belum diisi.' };
    }

    if (!/^https:\/\/[a-z0-9.-]+\.[a-z]{2,}/i.test(projectUrl)) {
      return {
        valid: false,
        reason: 'Format URL tidak valid. Gunakan awalan https:// (contoh: https://plnkcrijuyjzsouacurf.supabase.co).'
      };
    }

    if (!key) {
      return { valid: false, reason: 'Supabase Publishable / Anon Key belum diisi.' };
    }

    if (/^https?:\/\//i.test(key)) {
      return {
        valid: false,
        reason: 'Kolom API Key berisi URL, bukan Publishable/Anon Key. Ambil key (eyJ... atau sb_publishable_...) dari Supabase Dashboard -> Project Settings -> API.'
      };
    }

    if (/service_role/i.test(key)) {
      return {
        valid: false,
        reason: 'Jangan gunakan service_role key di frontend. Gunakan Publishable Key atau Anon Key.'
      };
    }

    if (key.length < 20) {
      return {
        valid: false,
        reason: 'API Key terlalu pendek. Pastikan Anda menyalin seluruh Publishable / Anon Key.'
      };
    }

    return {
      valid: true,
      projectUrl,
      restEndpoint,
      publishableKey: key
    };
  }

  function buildHeaders(key) {
    return {
      apikey: key,
      Authorization: `Bearer ${key}`,
      Accept: 'application/json'
    };
  }

  function parseRowTimestamp(row, fallbackMs) {
    const candidates = [row.created_at, row.updated_at, row.timestamp, row.waktu, row.inserted_at];
    for (let i = 0; i < candidates.length; i += 1) {
      const val = candidates[i];
      if (val !== undefined && val !== null && val !== '') {
        const parsed = typeof val === 'number' ? val : Date.parse(val);
        if (!Number.isNaN(parsed)) {
          return parsed;
        }
      }
    }
    return fallbackMs;
  }

  function mapSupabaseRows(rows) {
    if (!Array.isArray(rows)) return [];
    const now = Date.now();
    const total = rows.length;

    const mapped = rows
      .filter((row) => row && row.nilai_kelembaban !== undefined && row.nilai_kelembaban !== null)
      .map((row, index) => {
        const rawAdc = Number(row.nilai_kelembaban);
        const adc = Number.isFinite(rawAdc)
          ? Math.min(4095, Math.max(0, Math.round(rawAdc)))
          : 0;

        let pump = String(row.status_pompa || '').trim().toUpperCase();
        if (pump !== 'NYALA' && pump !== 'MATI') {
          pump = adc > THRESHOLD_ADC ? 'NYALA' : 'MATI';
        }

        // If table lacks timestamp column, synthesize 5-second spacing ending at now
        const fallbackTs = now - (total - 1 - index) * 5000;
        const ts = parseRowTimestamp(row, fallbackTs);

        return {
          id: row.id !== undefined ? row.id : index,
          timestamp: ts,
          nilai_kelembaban: adc,
          status_pompa: pump
        };
      });

    // Sort chronologically ascending for chart rendering
    mapped.sort((a, b) => {
      if (a.timestamp !== b.timestamp) return a.timestamp - b.timestamp;
      return Number(a.id) - Number(b.id);
    });

    return mapped;
  }

  async function requestRows(restEndpoint, key, limit) {
    const headers = buildHeaders(key);
    const queryAttempts = [
      `${restEndpoint}?select=*&order=created_at.desc&limit=${limit}`,
      `${restEndpoint}?select=*&order=id.desc&limit=${limit}`,
      `${restEndpoint}?select=*&limit=${limit}`
    ];

    let lastResponse = null;
    let lastErrorText = '';

    for (let i = 0; i < queryAttempts.length; i += 1) {
      const url = queryAttempts[i];
      const res = await fetch(url, { method: 'GET', headers });
      lastResponse = res;

      if (res.ok) {
        const data = await res.json();
        return { ok: true, status: res.status, rows: data };
      }

      lastErrorText = await res.text().catch(() => '');

      // Retry next query shape only on 400 Bad Request (e.g., missing created_at/id column)
      if (res.status !== 400) {
        break;
      }
    }

    return {
      ok: false,
      status: lastResponse ? lastResponse.status : 0,
      errorText: lastErrorText
    };
  }

  function diagnoseHttpError(status, errorText) {
    if (status === 401) {
      return 'HTTP 401: API Key ditolak Supabase. Pastikan Publishable / Anon Key benar.';
    }
    if (status === 403) {
      return 'HTTP 403: Akses ditolak oleh RLS Policy. Tambahkan policy SELECT untuk role anon pada tabel penyiraman.';
    }
    if (status === 404) {
      return 'HTTP 404: Tabel penyiraman tidak ditemukan pada project Supabase ini.';
    }
    if (status >= 400) {
      return `HTTP ${status}: ${errorText || 'Gagal membaca data dari Supabase REST API.'}`;
    }
    return 'Gagal terhubung ke server Supabase. Periksa koneksi internet atau konfigurasi CORS/URL.';
  }

  async function testConnection(rawUrl, rawKey) {
    const check = validateCredentials(rawUrl, rawKey);
    if (!check.valid) {
      return { ok: false, message: check.reason };
    }

    try {
      const result = await requestRows(check.restEndpoint, check.publishableKey, 5);
      if (!result.ok) {
        return {
          ok: false,
          status: result.status,
          message: diagnoseHttpError(result.status, result.errorText)
        };
      }

      const mapped = mapSupabaseRows(result.rows);
      if (mapped.length === 0) {
        return {
          ok: true,
          status: result.status,
          count: 0,
          latest: null,
          restEndpoint: check.restEndpoint,
          message:
            'Koneksi HTTP 200 berhasil ke tabel penyiraman, namun data masih kosong (atau RLS SELECT belum mengembalikan baris).'
        };
      }

      const latest = mapped[mapped.length - 1];
      return {
        ok: true,
        status: result.status,
        count: mapped.length,
        latest,
        restEndpoint: check.restEndpoint,
        message: `Terhubung! Ditemukan ${mapped.length} data terbaru (ADC terakhir: ${latest.nilai_kelembaban}, Pompa: ${latest.status_pompa}).`
      };
    } catch (err) {
      return {
        ok: false,
        message: `Koneksi jaringan gagal: ${err && err.message ? err.message : 'Network error'}`
      };
    }
  }

  async function fetchTelemetry(rawUrl, rawKey, limit) {
    const check = validateCredentials(rawUrl, rawKey);
    if (!check.valid) {
      return { ok: false, invalidConfig: true, message: check.reason, points: [] };
    }

    try {
      const result = await requestRows(check.restEndpoint, check.publishableKey, limit || 120);
      if (!result.ok) {
        return {
          ok: false,
          status: result.status,
          message: diagnoseHttpError(result.status, result.errorText),
          points: []
        };
      }

      const points = mapSupabaseRows(result.rows);
      return {
        ok: true,
        status: result.status,
        restEndpoint: check.restEndpoint,
        points
      };
    } catch (err) {
      return {
        ok: false,
        message: `Gagal mengambil data dari Supabase: ${err && err.message ? err.message : 'Network error'}`,
        points: []
      };
    }
  }

  global.SupabaseClient = {
    DEFAULT_PROJECT_URL,
    DEFAULT_REST_ENDPOINT,
    DEFAULT_PUBLISHABLE_KEY,
    TABLE_NAME,
    normalizeSupabaseUrls,
    validateCredentials,
    testConnection,
    fetchTelemetry
  };
})(window);
