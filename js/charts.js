/**
 * charts.js
 * Custom HiDPI Canvas Line Chart for Soil Moisture ADC Monitoring (0 - 4095)
 * Zero external network dependencies.
 */
(function (global) {
  'use strict';

  const THRESHOLD_ADC = 2500;
  const ADC_MAX = 4095;
  const ADC_MIN = 0;

  class MoistureLineChart {
    constructor(options) {
      this.canvas = options.canvas;
      this.stage = options.stage;
      this.tooltip = options.tooltip;
      this.tooltipTime = options.tooltipTime;
      this.tooltipVal = options.tooltipVal;
      this.tooltipPump = options.tooltipPump;

      this.ctx = this.canvas.getContext('2d');
      this.data = [];
      this.rangeKey = '1h';
      this.hoverIndex = -1;
      this.padding = { top: 20, right: 20, bottom: 34, left: 52 };
      this.pointCoords = [];

      this._bindEvents();
      this._observeResize();
    }

    setData(points, rangeKey) {
      this.data = Array.isArray(points) ? points : [];
      if (rangeKey) {
        this.rangeKey = rangeKey;
      }
      this.hoverIndex = -1;
      this._hideTooltip();
      this.draw();
    }

    _observeResize() {
      if (typeof ResizeObserver !== 'undefined' && this.stage) {
        this.resizeObserver = new ResizeObserver(() => this.draw());
        this.resizeObserver.observe(this.stage);
      } else {
        window.addEventListener('resize', () => this.draw());
      }
    }

    _bindEvents() {
      const handleMove = (clientX, clientY) => {
        if (!this.data.length || !this.pointCoords.length) return;
        const rect = this.canvas.getBoundingClientRect();
        const x = clientX - rect.left;
        const y = clientY - rect.top;

        if (
          x < this.padding.left - 8 ||
          x > rect.width - this.padding.right + 8 ||
          y < this.padding.top - 8 ||
          y > rect.height - this.padding.bottom + 8
        ) {
          if (this.hoverIndex !== -1) {
            this.hoverIndex = -1;
            this._hideTooltip();
            this.draw();
          }
          return;
        }

        let closestIdx = 0;
        let minDist = Infinity;
        for (let i = 0; i < this.pointCoords.length; i += 1) {
          const dist = Math.abs(this.pointCoords[i].x - x);
          if (dist < minDist) {
            minDist = dist;
            closestIdx = i;
          }
        }

        if (closestIdx !== this.hoverIndex) {
          this.hoverIndex = closestIdx;
          this.draw();
        }
        this._showTooltip(this.pointCoords[closestIdx], this.data[closestIdx], rect.width);
      };

      this.canvas.addEventListener('mousemove', (e) => {
        handleMove(e.clientX, e.clientY);
      });

      this.canvas.addEventListener('mouseleave', () => {
        this.hoverIndex = -1;
        this._hideTooltip();
        this.draw();
      });

      this.canvas.addEventListener(
        'touchstart',
        (e) => {
          if (e.touches && e.touches.length > 0) {
            handleMove(e.touches[0].clientX, e.touches[0].clientY);
          }
        },
        { passive: true }
      );

      this.canvas.addEventListener(
        'touchmove',
        (e) => {
          if (e.touches && e.touches.length > 0) {
            handleMove(e.touches[0].clientX, e.touches[0].clientY);
          }
        },
        { passive: true }
      );
    }

    _showTooltip(coord, point, canvasWidth) {
      if (!this.tooltip || !coord || !point) return;

      const date = new Date(point.timestamp);
      const timeStr = date.toLocaleTimeString('id-ID', {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit'
      });

      this.tooltipTime.textContent = timeStr;
      this.tooltipVal.textContent = `nilai_kelembaban: ${point.nilai_kelembaban} ADC`;
      this.tooltipPump.textContent = `status_pompa: ${point.status_pompa}`;

      const clampedX = Math.min(Math.max(coord.x, 86), canvasWidth - 86);
      const clampedY = Math.max(coord.y - 10, 68);

      this.tooltip.style.left = `${clampedX}px`;
      this.tooltip.style.top = `${clampedY}px`;
      this.tooltip.classList.add('is-visible');
    }

    _hideTooltip() {
      if (this.tooltip) {
        this.tooltip.classList.remove('is-visible');
      }
    }

    draw() {
      if (!this.canvas || !this.stage) return;

      const width = this.stage.clientWidth;
      const height = this.stage.clientHeight;
      if (width <= 0 || height <= 0) return;

      const dpr = window.devicePixelRatio || 1;
      this.canvas.width = Math.floor(width * dpr);
      this.canvas.height = Math.floor(height * dpr);

      const ctx = this.ctx;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);

      const pad = this.padding;
      const plotW = Math.max(10, width - pad.left - pad.right);
      const plotH = Math.max(10, height - pad.top - pad.bottom);

      const yForAdc = (adc) => {
        const clamped = Math.min(ADC_MAX, Math.max(ADC_MIN, adc));
        const ratio = (clamped - ADC_MIN) / (ADC_MAX - ADC_MIN);
        return pad.top + plotH - ratio * plotH;
      };

      const yThreshold = yForAdc(THRESHOLD_ADC);

      // 1. Background Zone Shading (Dry > 2500 above, Wet <= 2500 below)
      ctx.fillStyle = 'rgba(239, 68, 68, 0.06)';
      ctx.fillRect(pad.left, pad.top, plotW, Math.max(0, yThreshold - pad.top));

      ctx.fillStyle = 'rgba(53, 214, 232, 0.07)';
      ctx.fillRect(pad.left, yThreshold, plotW, Math.max(0, pad.top + plotH - yThreshold));

      // 2. Horizontal Gridlines & Y-Axis Labels
      const yTicks = [0, 1000, 2000, 2500, 3500, 4095];
      ctx.font = '600 11px "Cascadia Code", Consolas, monospace';
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';

      yTicks.forEach((tick) => {
        const y = yForAdc(tick);
        const isThreshold = tick === THRESHOLD_ADC;

        ctx.beginPath();
        ctx.moveTo(pad.left, y);
        ctx.lineTo(pad.left + plotW, y);
        if (isThreshold) {
          ctx.setLineDash([6, 4]);
          ctx.strokeStyle = '#EF4444';
          ctx.lineWidth = 1.6;
        } else {
          ctx.setLineDash([]);
          ctx.strokeStyle = '#E3EAF3';
          ctx.lineWidth = 1;
        }
        ctx.stroke();
        ctx.setLineDash([]);

        ctx.fillStyle = isThreshold ? '#DC2626' : '#718096';
        ctx.fillText(String(tick), pad.left - 8, y);
      });

      // Threshold Label Tag inside plot
      ctx.save();
      ctx.font = '700 10.5px "Segoe UI", sans-serif';
      const labelText = 'Batas Kering (2500)';
      const labelWidth = ctx.measureText(labelText).width + 14;
      const badgeX = pad.left + 8;
      const badgeY = Math.max(pad.top + 4, yThreshold - 22);

      ctx.fillStyle = 'rgba(239, 68, 68, 0.12)';
      ctx.strokeStyle = 'rgba(239, 68, 68, 0.35)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      if (typeof ctx.roundRect === 'function') {
        ctx.roundRect(badgeX, badgeY, labelWidth, 18, 5);
      } else {
        ctx.rect(badgeX, badgeY, labelWidth, 18);
      }
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#B91C1C';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(labelText, badgeX + 7, badgeY + 9);
      ctx.restore();

      if (!this.data.length) return;

      // 3. Compute Point Coordinates
      const n = this.data.length;
      this.pointCoords = this.data.map((pt, idx) => {
        const x = n === 1 ? pad.left + plotW / 2 : pad.left + (idx / (n - 1)) * plotW;
        const y = yForAdc(pt.nilai_kelembaban);
        return { x, y, pt };
      });

      // 4. X-Axis Time Labels
      const maxLabels = width < 520 ? 4 : 6;
      const step = Math.max(1, Math.floor((n - 1) / (maxLabels - 1)));
      ctx.font = '500 11px "Cascadia Code", Consolas, monospace';
      ctx.fillStyle = '#718096';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';

      for (let i = 0; i < n; i += step) {
        const coord = this.pointCoords[i];
        const d = new Date(coord.pt.timestamp);
        const label = d.toLocaleTimeString('id-ID', {
          hour: '2-digit',
          minute: '2-digit'
        });

        // Prevent clipping on far edges
        if (i === 0) ctx.textAlign = 'left';
        else if (i >= n - step) ctx.textAlign = 'right';
        else ctx.textAlign = 'center';

        ctx.fillText(label, coord.x, pad.top + plotH + 10);
      }

      // Ensure last timestamp is drawn cleanly
      if (n > 1 && (n - 1) % step !== 0) {
        const lastCoord = this.pointCoords[n - 1];
        const lastPrevX = this.pointCoords[Math.floor((n - 1) / step) * step].x;
        if (lastCoord.x - lastPrevX > 48) {
          const d = new Date(lastCoord.pt.timestamp);
          ctx.textAlign = 'right';
          ctx.fillText(
            d.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }),
            lastCoord.x,
            pad.top + plotH + 10
          );
        }
      }

      // 5. Gradient Area Fill Under Line
      const areaGrad = ctx.createLinearGradient(0, pad.top, 0, pad.top + plotH);
      areaGrad.addColorStop(0, 'rgba(36, 118, 210, 0.24)');
      areaGrad.addColorStop(0.55, 'rgba(53, 214, 232, 0.14)');
      areaGrad.addColorStop(1, 'rgba(53, 214, 232, 0.01)');

      ctx.beginPath();
      ctx.moveTo(this.pointCoords[0].x, pad.top + plotH);
      for (let i = 0; i < this.pointCoords.length; i += 1) {
        ctx.lineTo(this.pointCoords[i].x, this.pointCoords[i].y);
      }
      ctx.lineTo(this.pointCoords[n - 1].x, pad.top + plotH);
      ctx.closePath();
      ctx.fillStyle = areaGrad;
      ctx.fill();

      // 6. Main Telemetry Line
      const lineGrad = ctx.createLinearGradient(pad.left, 0, pad.left + plotW, 0);
      lineGrad.addColorStop(0, '#123E9C');
      lineGrad.addColorStop(0.6, '#2476D2');
      lineGrad.addColorStop(1, '#35D6E8');

      ctx.beginPath();
      this.pointCoords.forEach((c, idx) => {
        if (idx === 0) ctx.moveTo(c.x, c.y);
        else ctx.lineTo(c.x, c.y);
      });
      ctx.strokeStyle = lineGrad;
      ctx.lineWidth = 2.4;
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      ctx.stroke();

      // 7. Highlight Latest Point
      const latest = this.pointCoords[n - 1];
      const latestIsDry = latest.pt.nilai_kelembaban > THRESHOLD_ADC;
      ctx.beginPath();
      ctx.arc(latest.x, latest.y, 4.5, 0, Math.PI * 2);
      ctx.fillStyle = latestIsDry ? '#EF4444' : '#2476D2';
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = '#FFFFFF';
      ctx.stroke();

      // 8. Hover Crosshair & Active Point
      if (this.hoverIndex >= 0 && this.hoverIndex < this.pointCoords.length) {
        const active = this.pointCoords[this.hoverIndex];
        const isDry = active.pt.nilai_kelembaban > THRESHOLD_ADC;

        ctx.beginPath();
        ctx.setLineDash([4, 4]);
        ctx.moveTo(active.x, pad.top);
        ctx.lineTo(active.x, pad.top + plotH);
        ctx.strokeStyle = 'rgba(6, 27, 58, 0.35)';
        ctx.lineWidth = 1.2;
        ctx.stroke();
        ctx.setLineDash([]);

        ctx.beginPath();
        ctx.arc(active.x, active.y, 6, 0, Math.PI * 2);
        ctx.fillStyle = isDry ? '#EF4444' : '#2476D2';
        ctx.fill();
        ctx.lineWidth = 2.5;
        ctx.strokeStyle = '#FFFFFF';
        ctx.stroke();
      }
    }
  }

  global.MoistureLineChart = MoistureLineChart;
})(window);
