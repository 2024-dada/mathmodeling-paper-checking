// 动态场景渲染引擎：按画质挡位（极致原画 / 高清标准 / 均衡流畅 / 极速省电）与当前主题自适应调度。
// 在均衡/省电挡位、减少动效或标签页隐藏时自动停帧，保证零空闲 GPU 占用。
const host = document.querySelector(".cityscape");
if (host) {
  const SCENES = {
    harbor: {
      img: { w: 1672, h: 941 },
      pipe: [[0.25, 0.537], [0.34, 0.533], [0.42, 0.528], [0.55, 0.512], [0.62, 0.497], [0.68, 0.48], [0.74, 0.462], [0.79, 0.445], [0.855, 0.418]],
      strips: [
        [[0.705, 0.02], [0.713, 0.19], [0.732, 0.265], [0.745, 0.42]],
        [[0.528, 0.29], [0.532, 0.52]],
        [[0.774, 0.21], [0.779, 0.42]],
        [[0.828, 0.0], [0.842, 0.22]],
      ],
      rail: [[0.0, 0.888], [0.14, 0.845], [0.29, 0.803], [0.43, 0.765], [0.56, 0.731], [0.7, 0.692], [0.82, 0.648]],
      windows: [[0.6, 0.2, 0.79, 0.56], [0.875, 0.22, 1.0, 0.66], [0.53, 0.38, 0.6, 0.55]],
      coreStroke: "#eafdff",
      rainStroke: "#cfe9ff",
      primaryGlow: "cyan",
      secondaryGlow: "ice",
    },
    cyber: {
      img: { w: 1600, h: 900 },
      pipe: [[0.08, 0.64], [0.24, 0.60], [0.41, 0.56], [0.58, 0.52], [0.76, 0.48], [0.92, 0.44]],
      strips: [
        [[0.22, 0.12], [0.22, 0.48]],
        [[0.48, 0.08], [0.48, 0.44]],
        [[0.69, 0.10], [0.69, 0.50]],
        [[0.84, 0.14], [0.84, 0.52]],
      ],
      rail: [[0.05, 0.86], [0.28, 0.81], [0.52, 0.76], [0.75, 0.71], [0.95, 0.67]],
      windows: [[0.15, 0.18, 0.38, 0.58], [0.55, 0.16, 0.88, 0.58]],
      coreStroke: "#ffe6f7",
      rainStroke: "#d8dcff",
      primaryGlow: "magenta",
      secondaryGlow: "cyan",
    },
    tongji: {
      img: { w: 1600, h: 900 },
      pipe: [],
      strips: [],
      rail: [],
      windows: [[0.38, 0.08, 0.98, 0.56], [0.18, 0.45, 0.92, 0.86]],
      coreStroke: "#ffe8f3",
      rainStroke: "#ffd6ea",
      primaryGlow: "sakura",
      secondaryGlow: "warm",
      sakuraPetals: true,
    },
  };

  const canvas = document.createElement("canvas");
  canvas.setAttribute("aria-hidden", "true");
  host.appendChild(canvas);
  const ctx = canvas.getContext("2d");
  let W = 0, H = 0, DPR = 1, map = null, raf = 0, last = 0, running = false;
  let pulses = [], sweeps = [], twinkles = [], drops = [], petals = [], railGlint = null, nextGlint = 0;

  const rnd = (a, b) => a + Math.random() * (b - a);
  function sprite(color, size = 64) {
    const c = document.createElement("canvas");
    c.width = c.height = size;
    const g = c.getContext("2d"), r = size / 2, grd = g.createRadialGradient(r, r, 0, r, r, r);
    grd.addColorStop(0, color);
    grd.addColorStop(0.25, color.replace(/[\d.]+\)$/, "0.45)"));
    grd.addColorStop(1, color.replace(/[\d.]+\)$/, "0)"));
    g.fillStyle = grd;
    g.fillRect(0, 0, size, size);
    return c;
  }
  const GLOW = {
    cyan: sprite("rgba(111,231,251,1)"),
    ice: sprite("rgba(160,244,255,1)"),
    warm: sprite("rgba(255,207,134,1)"),
    magenta: sprite("rgba(255,92,175,1)"),
    sakura: sprite("rgba(255,162,205,1)"),
  };

  const getQuality = () => document.documentElement.dataset.quality || "high";
  const getSceneSpec = () => {
    const th = document.documentElement.dataset.theme;
    return th === "cyber" ? SCENES.cyber : th === "tongji" ? SCENES.tongji : SCENES.harbor;
  };

  function line(pts) {
    const P = pts.map(([x, y]) => [map.x + x * map.w, map.y + y * map.h]);
    const L = [0];
    for (let i = 1; i < P.length; i++) L.push(L[i - 1] + Math.hypot(P[i][0] - P[i - 1][0], P[i][1] - P[i - 1][1]));
    return { P, L, len: L[L.length - 1] };
  }
  function at(l, s) {
    s = Math.max(0, Math.min(l.len, s));
    let i = 1;
    while (i < l.L.length - 1 && l.L[i] < s) i++;
    const k = (s - l.L[i - 1]) / (l.L[i] - l.L[i - 1] || 1);
    return [l.P[i - 1][0] + (l.P[i][0] - l.P[i - 1][0]) * k, l.P[i - 1][1] + (l.P[i][1] - l.P[i - 1][1]) * k];
  }

  function layout() {
    const q = getQuality();
    const spec = getSceneSpec();
    const rawDpr = window.devicePixelRatio || 1;
    DPR = q === "ultra" ? Math.min(rawDpr, 2) : Math.min(rawDpr, 1.25);
    W = host.clientWidth;
    H = host.clientHeight;
    if (!W || !H) return;
    canvas.width = Math.round(W * DPR);
    canvas.height = Math.round(H * DPR);
    const pos = getComputedStyle(host).backgroundPosition.split(",")[0].trim().split(/\s+/);
    const pct = (v, d) => v && v.endsWith("%") ? parseFloat(v) / 100 : v === "right" || v === "bottom" ? 1 : v === "left" || v === "top" ? 0 : d;
    const s = Math.max(W / spec.img.w, H / spec.img.h), w = spec.img.w * s, h = spec.img.h * s;
    map = { x: (W - w) * pct(pos[0], 0.5), y: (H - h) * pct(pos[1], 0.5), w, h, s };
    const pipe = spec.pipe.length ? line(spec.pipe) : null;
    const rail = spec.rail.length ? line(spec.rail) : null;
    const strips = spec.strips.map(line);
    const pulseCount = pipe ? (q === "ultra" ? 5 : 3) : 0;
    pulses = Array.from({ length: pulseCount }, (_, i) => ({ l: pipe, s: pipe.len * (i / pulseCount), v: rnd(0.05, 0.08) * pipe.len, tail: rnd(0.14, 0.22) * pipe.len, a: rnd(0.8, 1) }));
    sweeps = strips.map(l => ({ l, s: rnd(-l.len, l.len), v: rnd(0.15, 0.25) * l.len, tail: l.len * 0.5 }));
    railGlint = rail ? { l: rail, s: -1 } : null;
    twinkles = [];
    const twinklePerZone = q === "ultra" ? 30 : 18;
    for (const [x0, y0, x1, y1] of spec.windows) {
      for (let i = 0; i < twinklePerZone; i++) {
        twinkles.push({ x: map.x + rnd(x0, x1) * map.w, y: map.y + rnd(y0, y1) * map.h, ph: rnd(0, 6.28), sp: rnd(0.15, 0.6), sz: rnd(1.4, 2.6) * Math.max(0.7, map.s), warm: Math.random() < 0.72 });
      }
    }
    const dropDivisor = q === "ultra" ? 11500 : 17500;
    drops = spec.sakuraPetals ? [] : Array.from({ length: Math.min(180, Math.round(W * H / dropDivisor)) }, () => ({ x: rnd(0, W), y: rnd(0, H), l: rnd(10, 22), v: rnd(7, 12), a: rnd(0.04, 0.1) }));
    const petalCount = spec.sakuraPetals ? (q === "ultra" ? 88 : 54) : 0;
    const PALETTE = ["#ffd9e8", "#ffb3d1", "#ffc6de", "#fff0f6", "#ff9ac4"];
    petals = Array.from({ length: petalCount }, (_, idx) => {
      // 三层景深：0 远景细瓣、1 中景主花瓣、2 近景柔焦大花瓣
      const layer = idx % 9 === 0 ? 2 : idx % 3 === 0 ? 0 : 1;
      const sz = layer === 2 ? rnd(8.5, 12.5) : layer === 1 ? rnd(5.0, 8.0) : rnd(2.8, 4.6);
      const speedScale = layer === 2 ? 1.38 : layer === 1 ? 1.0 : 0.66;
      return {
        layer,
        x: rnd(-40, W + 80),
        y: rnd(-60, H),
        sz,
        vy: rnd(24, 48) * speedScale,
        vx: rnd(-34, -12) * speedScale,
        swayAmp: rnd(16, 36) * speedScale,
        swaySpd: rnd(0.7, 1.6),
        ph: rnd(0, 6.28),
        rot: rnd(0, 6.28),
        vr: rnd(-1.5, 1.5),
        tilt: rnd(0, 6.28),
        vt: rnd(1.4, 3.2),
        color: PALETTE[idx % PALETTE.length],
        a: layer === 2 ? rnd(0.28, 0.48) : layer === 1 ? rnd(0.55, 0.88) : rnd(0.32, 0.56),
      };
    });
  }

  function comet(c, glow, width) {
    const n = getQuality() === "ultra" ? 14 : 10;
    let prev = at(c.l, c.s - c.tail);
    for (let i = n - 1; i >= 0; i--) {
      const p = at(c.l, c.s - c.tail * i / n), k = 1 - i / n, a = (c.a ?? 0.8) * k * k;
      const g = width * (5 + 9 * k);
      ctx.globalAlpha = a * 0.7;
      ctx.drawImage(glow, p[0] - g, p[1] - g, g * 2, g * 2);
      ctx.globalAlpha = a;
      ctx.beginPath();
      ctx.moveTo(prev[0], prev[1]);
      ctx.lineTo(p[0], p[1]);
      ctx.stroke();
      prev = p;
    }
  }

  let probe = { n: 0, sum: 0, prev: 0, done: false };
  function frame(t) {
    if (!running) return;
    raf = requestAnimationFrame(frame);
    if (!probe.done) {
      if (probe.prev) { probe.sum += t - probe.prev; probe.n++; }
      probe.prev = t;
      if (probe.n >= 120 || probe.sum > 4000) {
        probe.done = true;
        if (probe.sum / Math.max(1, probe.n) > 58 && getQuality() !== "ultra") {
          document.documentElement.classList.add("scene-lite");
          stop();
          return;
        }
      }
    }
    const minStep = getQuality() === "ultra" ? 22 : 33;
    if (t - last < minStep) return;
    const dt = Math.min(0.1, (t - last) / 1000 || 0.033);
    last = t;
    if (!map) layout();
    if (!map) return;

    const spec = getSceneSpec();
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    ctx.clearRect(0, 0, W, H);
    ctx.globalCompositeOperation = "lighter";
    ctx.lineCap = "round";
    const sc = Math.max(0.8, map.s * 1.3);

    ctx.strokeStyle = spec.coreStroke;
    ctx.lineWidth = 2.2 * sc;
    for (const p of pulses) {
      p.s += p.v * dt;
      if (p.s - p.tail > p.l.len) { p.s = rnd(-0.2, 0) * p.l.len; p.v = rnd(0.045, 0.075) * p.l.len; }
      comet(p, GLOW[spec.primaryGlow], 2.6 * sc);
    }
    ctx.lineWidth = 1.2 * sc;
    for (const w of sweeps) {
      w.s += w.v * dt;
      if (w.s - w.tail > w.l.len) w.s = rnd(-1.5, -0.2) * w.l.len;
      w.a = 0.75;
      comet(w, GLOW[spec.secondaryGlow], 1.8 * sc);
    }
    if (railGlint && t > nextGlint && railGlint.s < 0) {
      railGlint.s = 0; railGlint.tail = railGlint.l.len * 0.18; railGlint.v = railGlint.l.len * 0.4; railGlint.a = 0.85;
    }
    if (railGlint && railGlint.s >= 0) {
      railGlint.s += railGlint.v * dt;
      comet(railGlint, GLOW[spec.secondaryGlow], 2 * sc);
      if (railGlint.s - railGlint.tail > railGlint.l.len) { railGlint.s = -1; nextGlint = t + rnd(4000, 8000); }
    }

    const ts = t / 1000;
    for (const k of twinkles) {
      const v = Math.sin(ts * k.sp + k.ph);
      if (v < 0.55) continue;
      const a = Math.min(1, (v - 0.55) * 2.2), g = k.sz * 5;
      ctx.globalAlpha = a * 0.85;
      ctx.drawImage(k.warm ? GLOW.warm : GLOW[spec.secondaryGlow], k.x - g, k.y - g, g * 2, g * 2);
    }

    ctx.globalCompositeOperation = "source-over";
    if (petals.length) {
      // 模拟樱花大道轻柔阵风起伏，让花瓣随春风成阵飘拂
      const gust = (Math.sin(ts * 0.38) * 0.55 + Math.sin(ts * 0.91 + 1.3) * 0.45) * 22;
      for (const p of petals) {
        p.y += (p.vy + Math.cos(ts * p.swaySpd + p.ph) * 6) * dt;
        p.x += (p.vx - gust * (p.layer === 2 ? 1.25 : 0.9) + Math.sin(ts * p.swaySpd + p.ph) * p.swayAmp) * dt;
        p.rot += p.vr * dt;
        p.tilt += p.vt * dt;
        if (p.y > H + 24) {
          p.y = rnd(-36, -12);
          p.x = rnd(W * 0.12, W + 110);
        }
        if (p.x < -50) {
          p.x = W + rnd(10, 70);
          p.y = rnd(-30, H * 0.72);
        }
        const flip = Math.max(0.22, Math.abs(Math.cos(p.tilt)));
        const s = p.sz;
        if (p.layer >= 1) {
          const g = s * (p.layer === 2 ? 2.6 : 1.8);
          ctx.globalAlpha = p.a * 0.26;
          ctx.drawImage(GLOW.sakura, p.x - g, p.y - g, g * 2, g * 2);
        }
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.scale(1, flip);
        ctx.globalAlpha = p.a;
        ctx.fillStyle = p.color;
        // 真实樱花瓣轮廓（顶端带浅 V 形缺刻，底部微尖）
        ctx.beginPath();
        ctx.moveTo(0, s);
        ctx.bezierCurveTo(-s * 0.82, s * 0.45, -s * 0.92, -s * 0.55, -s * 0.24, -s);
        ctx.lineTo(0, -s * 0.72);
        ctx.lineTo(s * 0.24, -s);
        ctx.bezierCurveTo(s * 0.92, -s * 0.55, s * 0.82, s * 0.45, 0, s);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      }
      ctx.globalAlpha = 1;
    } else {
      ctx.strokeStyle = spec.rainStroke;
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (const d of drops) {
        d.y += d.v * dt * 60;
        d.x -= d.v * dt * 9;
        if (d.y > H) { d.y = -20; d.x = rnd(0, W + 60); }
        ctx.moveTo(d.x, d.y);
        ctx.lineTo(d.x - d.l * 0.15, d.y + d.l);
      }
      ctx.globalAlpha = 0.07;
      ctx.stroke();
      ctx.globalAlpha = 1;
    }
  }

  function shouldPause() {
    const root = document.documentElement;
    const q = getQuality();
    if (q === "balanced" || q === "saver") return true;
    if (!["harbor", "tongji", "cyber"].includes(root.dataset.theme)) return true;
    if (parseFloat(getComputedStyle(root).getPropertyValue("--scenery-strength")) <= 0.02) return true;
    return root.dataset.motion === "reduce" || matchMedia("(prefers-reduced-motion: reduce)").matches;
  }

  function start() {
    if (running || shouldPause() || document.hidden || (document.documentElement.classList.contains("scene-lite") && getQuality() !== "ultra")) return;
    running = true;
    layout();
    last = 0;
    raf = requestAnimationFrame(frame);
  }
  function stop() {
    running = false;
    cancelAnimationFrame(raf);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
  }
  function syncScene() {
    if (shouldPause()) stop();
    else if (running) layout();
    else start();
  }

  let rt;
  addEventListener("resize", () => { clearTimeout(rt); rt = setTimeout(() => { if (running) layout(); }, 150); });
  document.addEventListener("visibilitychange", () => document.hidden ? stop() : start());
  window.addEventListener("papersim:appearance", syncScene);
  new MutationObserver(syncScene).observe(document.documentElement, { attributes: true, attributeFilter: ["data-motion", "data-theme", "data-quality"] });
  matchMedia("(prefers-reduced-motion: reduce)").addEventListener?.("change", syncScene);
  start();
}
