(() => {
  const root = document.documentElement;
  const key = "papersim-appearance-v3", prevKey = "papersim-appearance-v2", oldKey = "papersim-appearance-v1";
  const THEMES = ["harbor", "tongji", "cyber", "obsidian", "porcelain", "jade", "paper", "system"];
  const THEME_META = {
    harbor: { label: "科研港夜色", color: "#060a13" },
    tongji: { label: "同济樱花夜", color: "#071326" },
    cyber: { label: "霓虹雨夜", color: "#0b081c" },
    obsidian: { label: "曜石深空", color: "#0c1017" },
    porcelain: { label: "雾蓝灰", color: "#c8d5e4" },
    jade: { label: "青瓷绿", color: "#f1f7f4" },
    paper: { label: "暖纸金", color: "#faf7f0" },
    system: { label: "跟随系统", color: "#060a13" },
  };
  const QUALITY_LABELS = { ultra: "极致原画", high: "高清标准", balanced: "均衡流畅", saver: "极速省电" };
  const PRESETS = {
    cinema: { label: "原画沉浸", patch: { quality: "ultra", glass: "vivid", background: 80, density: "comfortable", concise: false, motion: false } },
    review: { label: "专注审稿", patch: { quality: "high", glass: "standard", width: "focus", size: 17, leading: 1.9, density: "comfortable", concise: false } },
    concise: { label: "简洁速览", patch: { quality: "balanced", glass: "standard", width: "standard", density: "compact", background: 45, concise: true } },
    eco: { label: "极速省电", patch: { quality: "saver", glass: "solid", background: 0, density: "compact", motion: true } },
  };
  const defaults = {
    theme: "jade",
    quality: "high",
    glass: "standard",
    font: "sans",
    size: 16,
    leading: 1.8,
    width: "standard",
    density: "comfortable",
    background: 62,
    concise: false,
    motion: false,
    contrast: false,
  };

  function normalize(raw = {}) {
    const one = (name, allowed) => allowed.includes(raw[name]) ? raw[name] : defaults[name];
    const number = (name, min, max) => typeof raw[name] === "number" && Number.isFinite(raw[name]) ? Math.min(max, Math.max(min, raw[name])) : defaults[name];
    return {
      theme: one("theme", THEMES),
      quality: one("quality", ["ultra", "high", "balanced", "saver"]),
      glass: one("glass", ["vivid", "standard", "solid"]),
      font: one("font", ["sans", "serif", "mono"]),
      size: number("size", 14, 20),
      leading: Math.round(number("leading", 1.5, 2.2) * 10) / 10,
      width: one("width", ["focus", "standard", "wide"]),
      density: one("density", ["compact", "comfortable", "spacious"]),
      background: number("background", 0, 100),
      concise: raw.concise === true,
      motion: raw.motion === true,
      contrast: raw.contrast === true,
      backgroundVersion: 3,
    };
  }

  function load() {
    try {
      let saved = JSON.parse(localStorage.getItem(key));
      if (!saved) {
        saved = JSON.parse(localStorage.getItem(prevKey));
        if (!saved) {
          saved = JSON.parse(localStorage.getItem(oldKey)) || {};
          delete saved.theme;
        }
      }
      if (saved && saved.backgroundVersion !== 3 && saved.background === 12) saved.background = defaults.background;
      return normalize(saved || {});
    } catch {
      return { ...defaults };
    }
  }

  let config = load();
  const scheme = matchMedia("(prefers-color-scheme: dark)");

  function resolvedTheme() {
    return config.theme === "system" ? (scheme.matches ? "harbor" : "porcelain") : config.theme;
  }

  function apply() {
    const activeTheme = resolvedTheme();
    root.dataset.theme = activeTheme;
    root.dataset.quality = config.quality;
    root.dataset.glass = config.quality === "saver" ? "solid" : config.glass;
    root.dataset.font = config.font;
    root.dataset.density = config.density;
    root.dataset.concise = config.concise ? "true" : "false";
    root.dataset.motion = (config.motion || config.quality === "saver") ? "reduce" : "normal";
    root.dataset.contrast = config.contrast ? "high" : "normal";
    root.style.setProperty("--ui-size", config.size + "px");
    root.style.setProperty("--ui-leading", String(config.leading));
    root.style.setProperty("--content-width", { focus: "1020px", standard: "1280px", wide: "1520px" }[config.width]);
    root.style.setProperty("--scenery-strength", String(config.quality === "saver" ? 0 : config.background / 100));
    document.querySelector('meta[name="theme-color"]')?.setAttribute("content", THEME_META[activeTheme]?.color || "#060a13");
    document.querySelectorAll("[data-toggle-concise]").forEach(btn => {
      btn.setAttribute("aria-pressed", String(config.concise));
      btn.classList.toggle("active", config.concise);
      const label = btn.querySelector("[data-concise-label]");
      if (label) label.textContent = config.concise ? "简洁中" : "简洁模式";
    });
    window.dispatchEvent(new CustomEvent("papersim:appearance", { detail: { ...config, resolvedTheme: activeTheme } }));
  }

  apply();
  scheme.addEventListener("change", apply);

  document.addEventListener("DOMContentLoaded", () => {
    apply();
    const panel = document.querySelector("#appearanceDialog");
    if (!panel) return;
    const status = panel.querySelector("[role=status]");
    const summaryBadge = panel.querySelector("#appearanceCurrentSummary");

    function sync() {
      panel.querySelectorAll("[name]").forEach(el => {
        const value = config[el.name];
        if (value === undefined) return;
        if (el.type === "radio") el.checked = el.value === String(value);
        else if (el.type === "checkbox") el.checked = Boolean(value);
        else el.value = String(value);
      });
      const sv = panel.querySelector("#appearanceSizeValue");
      const lv = panel.querySelector("#appearanceLeadingValue");
      const bv = panel.querySelector("#appearanceBackgroundValue");
      if (sv) sv.textContent = config.size + " px";
      if (lv) lv.textContent = config.leading.toFixed(1);
      if (bv) bv.textContent = (config.quality === "saver" ? "0%（省电关闭）" : config.background + "%");
      if (summaryBadge) {
        const thLabel = THEME_META[config.theme]?.label || config.theme;
        summaryBadge.textContent = `${thLabel} · ${QUALITY_LABELS[config.quality]}${config.concise ? " · 简洁浏览" : ""}`;
      }
      document.querySelectorAll("[data-toggle-concise]").forEach(btn => {
        btn.setAttribute("aria-pressed", String(config.concise));
        btn.classList.toggle("active", config.concise);
      });
    }

    function save(msg = "已即时生效并保存在当前浏览器。") {
      apply();
      sync();
      try {
        localStorage.setItem(key, JSON.stringify(config));
        if (status) status.textContent = msg;
      } catch {
        if (status) status.textContent = "已应用；当前浏览器隐私设置限制保存，刷新后可能恢复默认。";
      }
    }

    // 选项卡切换
    const tabBtns = [...panel.querySelectorAll("[data-ap-tab]")];
    const tabPanes = [...panel.querySelectorAll("[data-ap-pane]")];
    function activateTab(tabId) {
      tabBtns.forEach(b => {
        const on = b.dataset.apTab === tabId;
        b.classList.toggle("on", on);
        b.setAttribute("aria-selected", String(on));
      });
      tabPanes.forEach(p => {
        p.hidden = p.dataset.apPane !== tabId;
      });
    }
    tabBtns.forEach(btn => {
      btn.addEventListener("click", () => activateTab(btn.dataset.apTab));
      btn.addEventListener("keydown", e => {
        const idx = tabBtns.indexOf(btn);
        if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
          e.preventDefault();
          const next = tabBtns[(idx + (e.key === "ArrowRight" ? 1 : tabBtns.length - 1)) % tabBtns.length];
          activateTab(next.dataset.apTab);
          next.focus();
        }
      });
    });

    // 保留当前主题的场景预设
    panel.querySelectorAll("[data-appearance-preset]").forEach(btn => {
      btn.addEventListener("click", () => {
        const preset = PRESETS[btn.dataset.appearancePreset];
        if (!preset) return;
        config = normalize({ ...config, ...preset.patch, theme: config.theme });
        save(`已启用「${preset.label}」模式（保留当前主题「${THEME_META[config.theme]?.label}」）。`);
      });
    });

    panel.addEventListener("input", e => {
      const el = e.target;
      if (!el.name || !Object.hasOwn(defaults, el.name)) return;
      const value = el.type === "checkbox" ? el.checked : el.type === "range" ? +el.value : el.value;
      config = normalize({ ...config, [el.name]: value });
      save();
    });

    document.querySelectorAll("[data-toggle-concise]").forEach(btn => {
      btn.addEventListener("click", () => {
        config = normalize({ ...config, concise: !config.concise });
        save(config.concise ? "已开启简洁浏览模式：收起次要说明与横幅，直达核心操作。" : "已切回完整导览视图。");
      });
    });

    let opener = null;
    document.querySelectorAll("[data-open-appearance]").forEach(button => {
      button.addEventListener("click", () => {
        opener = button;
        sync();
        panel.showModal();
        (panel.querySelector("[data-ap-tab].on") || panel.querySelector("input:checked"))?.focus();
      });
    });
    panel.querySelector("[data-close-appearance]")?.addEventListener("click", () => panel.close());
    panel.querySelector("[data-appearance-done]")?.addEventListener("click", () => panel.close());
    panel.querySelector("[data-reset-appearance]")?.addEventListener("click", () => {
      config = { ...defaults };
      save("已恢复默认外观与画质设置。");
    });
    panel.addEventListener("click", e => {
      if (e.target === panel) panel.close();
    });
    panel.addEventListener("close", () => opener?.focus());
    window.addEventListener("papersim:set-theme", e => {
      const nextTheme = e.detail?.theme;
      if (nextTheme && THEMES.includes(nextTheme)) {
        config = normalize({ ...config, theme: nextTheme });
        save(`已切换至「${THEME_META[nextTheme]?.label || nextTheme}」主题场景。`);
      }
    });
    window.addEventListener("storage", e => {
      if (e.key === key) {
        config = load();
        apply();
        sync();
      }
    });

    const sections = [...document.querySelectorAll("#upload,#detectionSettings,#modelSettings,#results,#history,#chatSection")];
    const observer = new IntersectionObserver(entries => {
      for (const entry of entries) {
        if (entry.isIntersecting) {
          document.querySelectorAll(".workspace-nav nav a, .mobile-links a").forEach(a => {
            if (a.hash === "#" + entry.target.id) a.setAttribute("aria-current", "location");
            else a.removeAttribute("aria-current");
          });
        }
      }
    }, { rootMargin: "-10% 0px -65% 0px" });
    sections.forEach(section => observer.observe(section));
    sync();
  });
})();
