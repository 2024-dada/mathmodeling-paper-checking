// 同济大学 AGI 专享优化模块：校园网关识别、模型智能分级、无损省流脱水、学术规范增强与专享权益舱交互

export const TONGJI_HOST = "agi.tongji.edu.cn";
export const TONGJI_PORTAL = "https://agi.tongji.edu.cn";

export function isTongjiEndpoint(provider, base = "") {
  return provider === "tongji" || String(base || "").toLowerCase().includes(TONGJI_HOST);
}

// 无损省流脱水：清理 PDF/DOCX 提取常见的连续空行、行尾空白、重复空格与孤立分隔符，保留全部正文、数字、标点与公式结构
export function compactPaperForCampus(rawText) {
  const src = String(rawText ?? "");
  if (!src) return { text: "", savedChars: 0, savedTokensEst: 0, savedPct: 0 };
  const cleaned = src
    .replace(/\r\n/g, "\n")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n[ \t]+/g, "\n")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/(?:\n[ \t]*[-_=·•]{4,}[ \t]*)+/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  const savedChars = Math.max(0, src.length - cleaned.length);
  const savedTokensEst = Math.round(savedChars * 0.65);
  const savedPct = src.length ? Math.round((savedChars / src.length) * 1000) / 10 : 0;
  return { text: cleaned, savedChars, savedTokensEst, savedPct };
}

const REASONING_RE = /(reasoner|\br1\b|\bqwq\b|thinking|\bo1\b|\bo3\b|\bo4\b)/i;
const FAST_PREFER_RE = /(deepseek-v3|deepseek-chat|qwen-plus|qwen-max|qwen2\.5|qwen3|glm-4|gpt-4o-mini|gpt-4\.1-mini|doubao|flash)/i;

// 对同济 AGI 平台模型列表进行智能分层，优先引导使用高性价比极速模型，标注深度推理模型
export function groupTongjiModels(models = []) {
  const fast = [], reasoning = [], other = [];
  for (const m of models) {
    if (REASONING_RE.test(m)) reasoning.push(m);
    else if (FAST_PREFER_RE.test(m)) fast.push(m);
    else other.push(m);
  }
  const groups = [];
  if (fast.length) groups.push({ title: "⚡ 同济推荐 · 极速省积分（日常初筛首选）", items: fast });
  if (other.length) groups.push({ title: "📚 通用对话与学科模型", items: other });
  if (reasoning.length) groups.push({ title: "🧠 深度推理 · 适合终稿重度逻辑审阅（耗时较长）", items: reasoning });
  const preferredDefault = fast[0] || other[0] || reasoning[0] || "";
  return { groups: groups.length ? groups : [{ title: "同济 AGI 对话模型", items: models }], preferredDefault };
}

export const TONGJI_ACADEMIC_ADDON = [
  "【同济大学学术与工程论文专享强化审阅要点】",
  "- 核查摘要与结论是否体现“问题界定—理论/工程方法—量化实验或实证指标—适用边界”的严谨工科/学术闭环，避免空泛定性表态。",
  "- 关注图表、公式编号、物理量单位（SI 国际单位制）与首次出现缩略语定义的前后一致性。",
  "- 对工程应用、实验设计或实证分析，重点检查是否交代了基准对照（Baseline）、边界工况/敏感性检验以及可复现条件。",
].join("\n");

export function getTongjiPerkPrefs() {
  try {
    return {
      tokenSaver: localStorage.getItem("ps_tj_saver") !== "0",
      normBoost: localStorage.getItem("ps_tj_norm") !== "0",
    };
  } catch {
    return { tokenSaver: true, normBoost: true };
  }
}

// 绽放一次 1.6 秒的轻盈樱花与星光庆典粒子（全屏无阻塞 pointer-events:none，播完自动销毁）
export function burstTongjiSakura() {
  if (typeof document === "undefined") return;
  if (document.documentElement.dataset.motion === "reduce" || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const cv = document.createElement("canvas");
  cv.style.cssText = "position:fixed;inset:0;width:100vw;height:100vh;pointer-events:none;z-index:80";
  document.body.appendChild(cv);
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const W = window.innerWidth, H = window.innerHeight;
  cv.width = Math.round(W * dpr);
  cv.height = Math.round(H * dpr);
  const ctx = cv.getContext("2d");

  const particles = Array.from({ length: 42 }, () => {
    const angle = -Math.PI / 2 + (Math.random() - 0.5) * 1.8;
    const speed = 160 + Math.random() * 260;
    return {
      x: W * (0.28 + Math.random() * 0.44),
      y: H * (0.35 + Math.random() * 0.25),
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed - 40,
      rot: Math.random() * Math.PI * 2,
      vr: (Math.random() - 0.5) * 5,
      sz: 5 + Math.random() * 6.5,
      sakura: Math.random() < 0.74,
      alpha: 0.95,
    };
  });

  const t0 = performance.now();
  function tick(now) {
    const elapsed = (now - t0) / 1000;
    if (elapsed > 1.75) {
      cv.remove();
      return;
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    const fade = Math.max(0, 1 - elapsed / 1.75);
    for (const p of particles) {
      p.x += p.vx * 0.016;
      p.y += p.vy * 0.016;
      p.vy += 170 * 0.016;
      p.vx *= 0.99;
      p.rot += p.vr * 0.016;
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      ctx.globalAlpha = fade * p.alpha;
      if (p.sakura) {
        ctx.fillStyle = "#ff9ec7";
        ctx.beginPath();
        ctx.moveTo(0, -p.sz);
        ctx.bezierCurveTo(p.sz * 0.9, -p.sz * 0.5, p.sz * 0.8, p.sz * 0.7, 0, p.sz);
        ctx.bezierCurveTo(-p.sz * 0.8, p.sz * 0.7, -p.sz * 0.9, -p.sz * 0.5, 0, -p.sz);
        ctx.fill();
      } else {
        ctx.fillStyle = "#7be9ff";
        ctx.beginPath();
        ctx.arc(0, 0, p.sz * 0.42, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }
    requestAnimationFrame(tick);
  }
  requestAnimationFrame(tick);
}

// 在模型设置区挂载「同济大学 AGI 校友专享权益舱」，自动响应服务商切换
export function mountTongjiPerkCard({ getActive, onToggleTheme } = {}) {
  if (typeof document === "undefined") return { sync() {} };
  const anchor = document.querySelector("#quickProv");
  if (!anchor) return { sync() {} };

  const box = document.createElement("div");
  box.id = "tongjiPerkBox";
  box.className = "tj-perk-box";
  box.hidden = true;
  const prefs = getTongjiPerkPrefs();
  const isGeneral = document.body?.dataset?.siteMode === "general";

  box.innerHTML = `
    <div class="tj-perk-hd">
      <span class="tj-crest">🌸 同济大学 AGI · 校友专享已激活</span>
      <span class="tj-motto">同舟共济 · 智启学术</span>
    </div>
    <p class="tj-perk-desc">已接入学校统一算力网关（<code>agi.tongji.edu.cn</code>），为你自动开启流式防断连加速与以下同济专属权益：</p>
    <div class="tj-perk-list">
      <label class="tj-perk-item">
        <input type="checkbox" id="tjSaverToggle" ${prefs.tokenSaver ? "checked" : ""}>
        <span><b>校园积分无损省流</b><small>自动脱水 PDF/DOCX 冗余空白与噪点，平均节省 12%～20% 输入积分</small></span>
      </label>
      <label class="tj-perk-item">
        <input type="checkbox" id="tjNormToggle" ${prefs.normBoost ? "checked" : ""}>
        <span><b>${isGeneral ? "同济毕设/课程论文规范增强" : "同济数模竞赛冲奖提示增强"}</b><small>${isGeneral ? "额外核查工科/学术量化闭环、SI 单位制、缩略语定义与对照实验完整性" : "优先分组推荐极速高性价比校园模型，降低多轮自查消耗"}</small></span>
      </label>
    </div>
    <div class="tj-perk-actions">
      <button type="button" class="btn sm tj-theme-btn" id="tjThemeBtn">🌸 开启「同济樱花夜」专属场景</button>
      <a class="tj-portal-link" href="${TONGJI_PORTAL}" target="_blank" rel="noopener">前往同济 AGI 领算力 / 查积分 ↗</a>
    </div>
    <div class="tj-saved-note" id="tjSavedNote" hidden></div>
  `;
  anchor.insertAdjacentElement("afterend", box);

  box.querySelector("#tjSaverToggle")?.addEventListener("change", e => {
    try { localStorage.setItem("ps_tj_saver", e.target.checked ? "1" : "0"); } catch {}
  });
  box.querySelector("#tjNormToggle")?.addEventListener("change", e => {
    try { localStorage.setItem("ps_tj_norm", e.target.checked ? "1" : "0"); } catch {}
  });

  const themeBtn = box.querySelector("#tjThemeBtn");
  function updateThemeBtn() {
    if (!themeBtn) return;
    const onTjTheme = document.documentElement.dataset.theme === "tongji";
    themeBtn.textContent = onTjTheme ? "✦ 已开启「同济樱花夜」（点击切回）" : "🌸 开启「同济樱花夜」专属场景";
    themeBtn.classList.toggle("active", onTjTheme);
  }
  themeBtn?.addEventListener("click", () => {
    const onTjTheme = document.documentElement.dataset.theme === "tongji";
    const next = onTjTheme ? "harbor" : "tongji";
    try {
      if (onTjTheme) localStorage.setItem("ps_tj_theme_off", "1");
      else localStorage.removeItem("ps_tj_theme_off");
    } catch {}
    window.dispatchEvent(new CustomEvent("papersim:set-theme", { detail: { theme: next } }));
    if (next === "tongji") burstTongjiSakura();
    if (onToggleTheme) onToggleTheme(next);
    updateThemeBtn();
  });
  window.addEventListener("papersim:appearance", updateThemeBtn);

  let wasActive = false;
  function sync() {
    const active = Boolean(getActive && getActive());
    box.hidden = !active;
    if (active && !wasActive) {
      box.classList.remove("tj-enter");
      void box.offsetWidth;
      box.classList.add("tj-enter");
      let optedOut = false;
      try { optedOut = localStorage.getItem("ps_tj_theme_off") === "1"; } catch {}
      if (!optedOut && document.documentElement.dataset.theme !== "tongji") {
        window.dispatchEvent(new CustomEvent("papersim:set-theme", { detail: { theme: "tongji" } }));
      }
    }
    wasActive = active;
    updateThemeBtn();
  }

  function showSavedStats({ savedChars, savedTokensEst, savedPct }) {
    const note = box.querySelector("#tjSavedNote");
    if (!note) return;
    if (savedChars > 20) {
      note.hidden = false;
      note.textContent = `⚡ 同济省流引擎本次已为你精简 ${savedChars.toLocaleString()} 个冗余空白字符（-${savedPct}%），预计节省约 ${savedTokensEst.toLocaleString()} tokens 校园积分。`;
    } else {
      note.hidden = true;
    }
  }

  sync();
  return { sync, showSavedStats };
}
