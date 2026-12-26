import { setupDesk, updateStep } from "./desk.js?v=1";
﻿// 一般论文检查附站前端交互：文件提取、API 调度、诊断渲染、导出与本地历史记录
import * as E from "./engine.js?v=desk1";
import { pdfToText } from "./pdftext.js?v=score13";
import { reportPdf, staticReportBody } from "./reportpdf.js?v=review14";
import { docxToText } from "./docxtext.js";
import {
  PAPER_TYPES,
  GENERAL_PROMPT_MODES,
  reviewGeneralPaper,
  reviewScope,
  buildGeneralPrompt,
} from "./general-review.js?v=desk1";
import {
  isTongjiEndpoint,
  groupTongjiModels,
  getTongjiPerkPrefs,
  mountTongjiPerkCard,
  burstTongjiSakura,
} from "./tongji.js?v=tongji3";

const $ = s => document.querySelector(s);
const scrollMode = () => document.documentElement.dataset.motion === "reduce" || matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth";
const esc = s => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const ALLOWED = /\.(pdf|docx|txt|md|tex)$/i;
const files = [];
let last = null;
let currentBatch = [];

const store = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch { } },
};
function toast(m) {
  const t = $("#toast");
  if (!t) return;
  t.textContent = m;
  t.classList.add("on");
  clearTimeout(t._h);
  t._h = setTimeout(() => t.classList.remove("on"), 1800);
}
const tick = () => new Promise(r => setTimeout(r, 0));

let detecting = false, inputGeneration = 0, progressValue = 0, runAbort = null;
function blocked() {
  if (!detecting) return false;
  toast("正在审阅中，请等待本次检查结束或点击“取消”");
  return true;
}
function setProgress(value, detail) {
  progressValue = Math.max(progressValue, Math.min(100, Math.round(value)));
  $("#progressFill").style.width = progressValue + "%";
  $("#progressPercent").textContent = progressValue + "%";
  $("#progressTrack").setAttribute("aria-valuenow", String(progressValue));
  if (detail) {
    $("#progressDetail").textContent = detail;
    $("#progressTrack").setAttribute("aria-valuetext", `${progressValue}%：${detail}`);
  }
}
function lockDetection(lock) {
  detecting = lock;
  const area = $("#analysisInputs");
  area.inert = lock;
  area.setAttribute("aria-disabled", String(lock));
  $("#results").inert = lock;
  document.body.classList.toggle("detecting", lock);
  $("#run").dataset.busy = lock ? "1" : "";
  $("#run").disabled = lock || !files.length;
  $("#run").textContent = lock ? "审阅中，请等待…" : "开始检查";
  $("#spin").style.display = lock ? "block" : "none";
  $("#progressState").textContent = lock ? "审阅中，请等待" : "检查完成";
  $("#progressTrack").setAttribute("aria-busy", String(lock));
  const cancelBtn = $("#cancelRun");
  if (cancelBtn) cancelBtn.hidden = !lock;
  if (lock) {
    window.dispatchEvent(new CustomEvent("papersim:run-start"));
    inputGeneration++;
    progressValue = 0;
    $("#runProgress").hidden = false;
    $("#runProgress").classList.remove("failed");
    document.querySelectorAll(".combo .pop").forEach(el => el.classList.remove("open"));
    $("#overlay").classList.remove("on");
    setProgress(0, "正在准备检查…");
    $("#runProgress").scrollIntoView({ behavior: scrollMode(), block: "center" });
  }
}
$("#cancelRun")?.addEventListener("click", () => {
  if (runAbort) runAbort.abort();
});
document.addEventListener("click", e => {
  if (!detecting) return;
  const r = $("#analysisInputs").getBoundingClientRect(), result = $("#results").getBoundingClientRect();
  if ((e.clientY >= r.top && e.clientY <= r.bottom) || (e.clientY >= result.top && e.clientY <= result.bottom)) {
    e.preventDefault();
    e.stopPropagation();
    blocked();
  }
}, true);

/* ---------------- 本地代理探测与文件提取 ---------------- */
(/^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname) ? fetch("api/ping") : Promise.resolve(null))
  .then(r => r && r.ok ? r.json() : null)
  .then(j => {
    if (j && j.papersim) {
      E.useLocalProxy("api/proxy");
      const n = $("#notice");
      n.classList.add("local");
      n.textContent = "本地模式：论文只在这台电脑上解析，大模型请求经本机转发，不受浏览器跨域限制。";
    }
  }).catch(() => { });

let pdfjs = null;
async function loadPdfjs() {
  if (!pdfjs) {
    pdfjs = await import("./vendor/pdf.min.mjs");
    pdfjs.GlobalWorkerOptions.workerSrc = new URL("./vendor/pdf.worker.min.mjs", import.meta.url).href;
  }
  return pdfjs;
}
async function readDoc(f, keepRefs) {
  let raw;
  if (/\.pdf$/i.test(f.name)) raw = await pdfToText(await loadPdfjs(), new Uint8Array(await f.arrayBuffer()));
  else if (/\.docx$/i.test(f.name)) raw = await docxToText(await f.arrayBuffer());
  else raw = await f.text();
  const doc = E.makeDocument(raw, f.name.replace(/\.[^.]+$/, ""), false, !keepRefs);
  return { ...doc, sourceText: E.reviewText(raw, keepRefs), rawLength: raw.length };
}

function addFiles(list) {
  if (blocked()) return;
  let n = 0;
  for (const f of list) {
    if (!ALLOWED.test(f.name)) continue;
    if (files.some(x => x.name === f.name && x.size === f.size)) continue;
    files.push(f);
    n++;
  }
  if (n < list.length) toast(`已跳过 ${list.length-n} 个重复或不支持的文件`);
  renderUpload();
}
function renderUpload() {
  const zone = $("#paperZone"), box = zone.querySelector(".chips");
  box.innerHTML = files.map((f, i) => `<div class="chip"><span class="ext">${esc(f.name.split(".").pop())}</span><span class="fn" title="${esc(f.name)}">${esc(f.name)}</span><span class="sz">${f.size < 1024 ? f.size + " B" : (f.size / 1024).toFixed(1) + " KB"}</span><button class="x" data-i="${i}" aria-label="移除 ${esc(f.name)}" title="移除">×</button></div>`).join("");
  zone.querySelector(".empty").style.display = files.length ? "none" : "";
  box.querySelectorAll(".x").forEach(b => b.onclick = e => {
    e.stopPropagation();
    if (blocked()) return;
    files.splice(+b.dataset.i, 1);
    renderUpload();
  });
  updateStep(files.length);
  const hasCheck = !!document.querySelector("#mode input:checked");
  const hasModel = !!chat.value && !!$("#key").value.trim();
  const busy = $("#run").dataset.busy === "1";
  $("#run").disabled = !files.length || !hasCheck || busy;
  if (!busy) {
    $("#log").style.color = "";
    $("#log").textContent = !files.length
      ? "先放入至少一篇待检查论文"
      : !hasCheck
        ? "请至少勾选一个检查维度"
        : !hasModel
          ? `已放入 ${files.length} 篇论文 · 请填写 API Key 并选择对话模型`
          : `已放入 ${files.length} 篇论文 · 模型 ${chat.value} 就绪`;
  }
}

async function entriesToFiles(items) {
  const out = [];
  async function walk(entry) {
    if (entry.isFile) out.push(await new Promise(r => entry.file(r)));
    else if (entry.isDirectory) {
      const reader = entry.createReader();
      let batch;
      do {
        batch = await new Promise(r => reader.readEntries(r));
        for (const e of batch) await walk(e);
      } while (batch.length);
    }
  }
  const entries = [...items].map(i => i.webkitGetAsEntry && i.webkitGetAsEntry()).filter(Boolean);
  if (!entries.length) return null;
  for (const e of entries) await walk(e);
  return out;
}
async function handleDrop(e) {
  e.preventDefault();
  e.stopPropagation();
  if (blocked()) return;
  const generation = inputGeneration;
  const list = (e.dataTransfer.items && await entriesToFiles(e.dataTransfer.items)) || [...e.dataTransfer.files];
  if (generation !== inputGeneration) return;
  addFiles(list);
}

const zone = $("#paperZone");
zone.onclick = () => { if (!blocked()) $("#picker").click(); };
zone.ondragover = e => { e.preventDefault(); e.stopPropagation(); zone.classList.add("drag"); $("#overlay").classList.remove("on"); };
zone.ondragleave = () => zone.classList.remove("drag");
zone.ondrop = e => { zone.classList.remove("drag"); dragDepth = 0; $("#overlay").classList.remove("on"); handleDrop(e); };
$("#picker").onchange = e => { addFiles([...e.target.files]); e.target.value = ""; };
let dragDepth = 0;
window.addEventListener("dragenter", e => { if ([...(e.dataTransfer?.types || [])].includes("Files") && !detecting) { dragDepth++; $("#overlay").classList.add("on"); } });
window.addEventListener("dragleave", () => { if (--dragDepth <= 0) { dragDepth = 0; $("#overlay").classList.remove("on"); } });
window.addEventListener("dragover", e => e.preventDefault());
window.addEventListener("drop", e => { dragDepth = 0; $("#overlay").classList.remove("on"); handleDrop(e); });

/* ---------------- 检查设置持久化 ---------------- */
{
  const savedType = store.get("ps_gen_type");
  if (savedType && PAPER_TYPES[savedType]) $("#paperType").value = savedType;
  const savedDisc = store.get("ps_gen_discipline");
  if (savedDisc != null) $("#discipline").value = savedDisc;
  const savedMode = store.get("ps_gen_pmode");
  if (savedMode) {
    const radio = document.querySelector(`input[name="promptMode"][value="${savedMode}"]`);
    if (radio) radio.checked = true;
  }
  const savedChecks = store.get("ps_gen_checks");
  if (savedChecks != null) {
    const want = savedChecks.split(",").filter(Boolean);
    document.querySelectorAll("#mode input").forEach(x => { x.checked = want.includes(x.dataset.check); });
  }
}
function showTypeGuide() {
  $("#typeGuide").textContent = $("#paperType").selectedOptions[0]?.dataset.guide || "";
}
showTypeGuide();
$("#paperType").onchange = e => {
  store.set("ps_gen_type", e.target.value);
  showTypeGuide();
};
$("#discipline").oninput = e => store.set("ps_gen_discipline", e.target.value.trim());
document.querySelectorAll('input[name="promptMode"]').forEach(r => r.onchange = () => {
  if (r.checked) store.set("ps_gen_pmode", r.value);
});
document.querySelectorAll("#mode input").forEach(inp => inp.onchange = () => {
  const selected = [...document.querySelectorAll("#mode input:checked")].map(x => x.dataset.check);
  store.set("ps_gen_checks", selected.join(","));
  renderUpload();
});

/* ---------------- 模型下拉与 API 账户（与主站共享 localStorage） ---------------- */
function Combo(el, { placeholder, onChange }) {
  el.innerHTML = `<div class="cv disabled"><span class="ph">${placeholder}</span><i>▾</i></div><div class="pop"><input type="text" placeholder="搜索或直接输入模型名"><ul></ul></div>`;
  const cv = el.querySelector(".cv"), pop = el.querySelector(".pop"), q = pop.querySelector("input"), ul = pop.querySelector("ul");
  const st = { groups: [], value: "", def: "", enabled: false, act: -1 };
  function draw() {
    const k = q.value.trim().toLowerCase();
    let html = "";
    for (const g of st.groups) {
      const items = g.items.filter(x => !k || x.toLowerCase().includes(k));
      if (!items.length) continue;
      html += `<li class="grp">${esc(g.title)} · ${items.length}</li>`;
      for (const x of items) html += `<li data-v="${esc(x)}" class="${x === st.value ? "sel" : ""}">${esc(x)}${x === st.def ? '<span class="tag">推荐</span>' : ""}</li>`;
    }
    if (k && !st.groups.some(g => g.items.includes(q.value.trim()))) html += `<li data-v="${esc(q.value.trim())}" class="custom">使用「${esc(q.value.trim())}」</li>`;
    ul.innerHTML = html || `<li class="grp">没有匹配的模型，可直接输入模型名</li>`;
    st.act = -1;
    ul.querySelectorAll("li[data-v]").forEach(li => li.onmousedown = e => { e.preventDefault(); set(li.dataset.v); close(); });
  }
  function set(v) { st.value = v; cv.querySelector("span").outerHTML = v ? `<span>${esc(v)}</span>` : `<span class="ph">${placeholder}</span>`; onChange && onChange(v); }
  function open() { if (detecting || !st.enabled) return; pop.classList.add("open"); q.value = ""; draw(); setTimeout(() => q.focus(), 0); ul.querySelector(".sel")?.scrollIntoView({ block: "center" }); }
  function close() { pop.classList.remove("open"); }
  cv.onclick = () => pop.classList.contains("open") ? close() : open();
  q.oninput = draw;
  q.onkeydown = e => {
    const lis = [...ul.querySelectorAll("li[data-v]")];
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      st.act = Math.max(0, Math.min(lis.length - 1, st.act + (e.key === "ArrowDown" ? 1 : -1)));
      lis.forEach((l, i) => l.classList.toggle("act", i === st.act));
      lis[st.act]?.scrollIntoView({ block: "nearest" });
    } else if (e.key === "Enter") {
      e.preventDefault();
      const li = lis[st.act] || lis[0];
      if (li) { set(li.dataset.v); close(); }
    } else if (e.key === "Escape") close();
  };
  q.onblur = () => setTimeout(close, 120);
  return {
    load(groups, def, autoOpen) {
      st.groups = groups; st.def = def || ""; st.enabled = true; cv.classList.remove("disabled");
      const all = groups.flatMap(g => g.items); set(all.includes(st.value) ? st.value : (def || ""));
      if (autoOpen) open();
    },
    disable(text) { st.groups = []; st.enabled = false; cv.classList.add("disabled"); set(""); if (text) cv.querySelector("span").textContent = text; },
    enableManual() { st.enabled = true; cv.classList.remove("disabled"); },
    get value() { return st.value; },
  };
}

const chat = Combo($("#cmChat"), {
  placeholder: "填好 key 后自动列出",
  onChange: v => {
    if (v) store.set("ps_model", v);
    if (typeof loadPrice === "function") loadPrice();
    renderUpload();
  },
});

let provider = null, balance = null, lastBalAt = 0, balancePromise = null;
let usage = { calls: 0, input: 0, output: 0, cached: 0, embed: 0 };
const SYM = { CNY: "¥", USD: "$" };
const money = (x, cur) => x == null || isNaN(x) ? "—" : `${SYM[cur] || ""}${Math.abs(x) < 1 ? x.toFixed(4) : x.toFixed(2)}`;
const fmtN = n => n.toLocaleString("en-US");

function priceKey() { return "ps_price_" + (chat.value || "_"); }
function loadPrice() {
  let p = null; try { p = JSON.parse(store.get(priceKey()) || "null"); } catch { }
  $("#pIn").value = p?.in ?? "";
  $("#pOut").value = p?.out ?? "";
  $("#pCur").value = p?.cur || (["openai", "openrouter", "anthropic", "gemini"].includes(provider) ? "USD" : "CNY");
}
function savePrice() {
  store.set(priceKey(), JSON.stringify({ in: $("#pIn").value, out: $("#pOut").value, cur: $("#pCur").value }));
  showUsage(usage);
}
["#pIn", "#pOut", "#pCur"].forEach(id => $(id).addEventListener("change", savePrice));

function estimate(u) {
  const pi = parseFloat($("#pIn").value), po = parseFloat($("#pOut").value);
  if (u.unreported || (!u.input && !u.output) ||
      (u.input && !(pi >= 0)) || (u.output && !(po >= 0))) return null;
  return ((u.input * (pi || 0)) + (u.output * (po || 0))) / 1e6;
}
function showUsage(u) {
  usage = u;
  $("#useS").textContent = `${u.calls} 次调用 · 输入 ${fmtN(u.input)} · 输出 ${fmtN(u.output)} tokens` + (u.cached ? ` · 缓存命中 ${fmtN(u.cached)}` : "");
  if (u.unreported) $("#useS").textContent += ` · ${u.unreported} 次未返回用量，统计不完整`;
  const est = estimate(u), cur = $("#pCur").value;
  if (est != null) { $("#costV").textContent = "≈ " + money(est, cur); $("#costS").textContent = "按填写的模型单价估算"; }
  else if (u.unreported || u.embed) { $("#costV").textContent = "—"; $("#costS").textContent = "用量不完整或涉及向量费用，请查看服务商账单"; }
  else if (u.calls) { $("#costV").textContent = "—"; $("#costS").textContent = "在“服务商、地址与单价”里填写单价即可估算金额"; }
  // 仪表显示本批累计量，历史与导出只使用本篇增量。
  if (detecting && u.calls && Date.now() - lastBalAt > 8000 && balance) refreshBalance(true);
}
async function refreshBalance(quiet = false) {
  const key = $("#key").value.trim();
  if (!key || !provider) { $("#balV").textContent = "—"; $("#balS").textContent = "填好 key 后自动查询"; return null; }
  if (!E.balanceSupported(provider)) { $("#balV").textContent = "—"; $("#balS").textContent = "该服务商没有公开的余额查询接口，请在官网控制台查看"; return null; }
  if (balancePromise) { await balancePromise; return refreshBalance(quiet); }
  if (!quiet) $("#balS").textContent = "查询中…";
  const account = `${provider}|${$("#base").value.trim()}|${key}`;
  let r;
  try {
    balancePromise = E.getBalance(provider, $("#base").value.trim(), key);
    r = await balancePromise;
  } finally { balancePromise = null; }
  if (account !== `${provider}|${$("#base").value.trim()}|${$("#key").value.trim()}`) return null;
  lastBalAt = Date.now();
  if (r.ok) {
    balance = r;
    $("#balV").textContent = r.amount != null ? money(r.amount, r.currency) : `已用 ${money(r.used, r.currency)}`;
    $("#balS").textContent = `${r.detail} · ${new Date(r.at).toLocaleTimeString()}`;
    return r;
  }
  $("#balV").textContent = "—";
  $("#balS").textContent = r.reason + (!E.net.proxied && /浏览器/.test(r.reason) ? "（本地版可查）" : "");
  return null;
}
$("#balRf").onclick = () => refreshBalance();

$("#prov").innerHTML = `<option value="">自动识别</option>` + Object.entries(E.PROVIDERS).map(([k, p]) => `<option value="${k}">${esc(p.name)}</option>`).join("") + `<option value="custom">自定义地址</option>`;
let seq = 0, timer = null;
function status(kind, text) { $("#st").className = "status " + kind; $("#stT").textContent = text; }
function showErr(t) { const e = $("#err"); e.textContent = t || ""; e.style.display = t ? "block" : "none"; }

function syncQuickProv() {
  const cur = $("#prov").value;
  document.querySelectorAll("#quickProv [data-qp]").forEach(b => {
    b.classList.toggle("on", b.dataset.qp === cur);
  });
  tjPerks?.sync();
}
const tjPerks = mountTongjiPerkCard({
  getActive: () => isTongjiEndpoint(provider || $("#prov").value, $("#base").value.trim()),
});
function persistEndpoint() {
  if (!$("#remember").checked) return;
  store.set("ps_prov", $("#prov").value || null);
  store.set("ps_base", $("#base").value.trim() || null);
}

async function detectModels(autoOpen = true) {
  clearTimeout(timer);
  const key = $("#key").value.trim(), my = ++seq;
  showErr("");
  if (!key) { status("", "未填写"); chat.disable(); provider = null; syncQuickProv(); refreshBalance(); renderUpload(); return; }
  if (key.length < 16) { status("", "key 太短"); renderUpload(); return; }
  status("busy", "识别中…");
  const base = $("#base").value.trim();
  const r = await E.detect(key, base || null);
  if (my !== seq || key !== $("#key").value.trim() || base !== $("#base").value.trim()) return;
  if (r.base && !base) $("#base").value = r.base;
  if (r.provider) $("#prov").value = E.PROVIDERS[r.provider] ? r.provider : "custom";
  provider = r.provider || null;
  syncQuickProv();
  persistEndpoint();
  balance = null;
  refreshBalance();
  if (r.ok) {
    const isTj = isTongjiEndpoint(r.provider, r.base || base);
    status("ok", `${r.providerName}${isTj ? " · 校友专享" : ""} · ${r.chat.length} 个对话模型`);
    const saved = store.get("ps_model");
    if (isTj) {
      const { groups, preferredDefault } = groupTongjiModels(r.chat);
      chat.load(groups, r.chat.includes(saved) ? saved : (preferredDefault || r.defaultChat), autoOpen);
    } else {
      chat.load([{ title: "对话模型", items: r.chat }], r.chat.includes(saved) ? saved : r.defaultChat, autoOpen);
    }
  } else {
    status("err", r.providerName ? `${r.providerName} · 无法获取列表` : "识别失败");
    showErr(r.error + (!E.net.proxied && /浏览器无法访问/.test(r.error) ? "。可以在“服务商与地址”里换中转地址，或使用本地版 papersim-web。" : ""));
    if (r.needsProvider) chat.disable("请先选择服务商");
    else if (r.chat && r.chat.length) chat.load([{ title: "常用模型（未验证）", items: r.chat }], r.chat[0], false);
    else { chat.disable("可在下拉框里直接输入模型名"); chat.enableManual(); }
    $("#adv").open = true;
  }
  loadPrice();
  renderUpload();
}
$("#key").addEventListener("input", () => {
  clearTimeout(timer);
  ++seq;
  chat.disable();
  if ($("#remember").checked) store.set("ps_key", $("#key").value.trim());
  timer = setTimeout(detectModels, 650);
  renderUpload();
});
$("#key").addEventListener("paste", () => { clearTimeout(timer); timer = setTimeout(detectModels, 50); });
$("#eye").onclick = () => { const k = $("#key"); k.type = k.type === "password" ? "text" : "password"; };
$("#remember").onchange = e => {
  const on = e.target.checked;
  store.set("ps_remember", on ? "1" : null);
  store.set("ps_key", on ? $("#key").value.trim() : null);
  store.set("ps_prov", on ? ($("#prov").value || null) : null);
  store.set("ps_base", on ? ($("#base").value.trim() || null) : null);
};
$("#prov").onchange = e => {
  const p = E.PROVIDERS[e.target.value];
  $("#base").value = p ? p.base : "";
  syncQuickProv();
  persistEndpoint();
  if (e.target.value === "custom") { $("#base").focus(); return; }
  detectModels();
};
$("#base").addEventListener("change", () => { persistEndpoint(); detectModels(); });
document.querySelectorAll("#quickProv [data-qp]").forEach(btn => {
  btn.onclick = () => {
    const qp = btn.dataset.qp;
    $("#prov").value = qp;
    $("#base").value = qp && E.PROVIDERS[qp] ? E.PROVIDERS[qp].base : "";
    syncQuickProv();
    persistEndpoint();
    if (qp === "tongji") burstTongjiSakura();
    if ($("#key").value.trim().length >= 16) detectModels(true);
    else {
      status("", qp === "tongji" ? "已激活同济专享 · 请填 key" : "未填写");
      $("#key").focus();
    }
  };
});
const client = (track = true) => chat.value ? new E.Client({ key: $("#key").value.trim(), base: $("#base").value.trim(), model: chat.value, onUsage: track ? showUsage : null }) : null;
$("#testBtn").onclick = async () => {
  const out = $("#testOut");
  if (!chat.value) { out.textContent = "请先选择模型"; return; }
  out.style.color = "";
  out.textContent = "测试中…";
  try {
    const r = await client(false).chatText("只回复两个字：可用", 0);
    out.textContent = `✓ 可用（模型回复：${r.trim().slice(0, 30)}）`;
    out.style.color = "var(--mint)";
  } catch (e) {
    out.textContent = `✗ ${e.message}`;
    out.style.color = "var(--magenta)";
  }
};
if (store.get("ps_remember")) {
  $("#remember").checked = true;
  const sp = store.get("ps_prov"), sb = store.get("ps_base");
  if (sp && (E.PROVIDERS[sp] || sp === "custom")) $("#prov").value = sp;
  if (sb) $("#base").value = sb;
  syncQuickProv();
  const k = store.get("ps_key");
  if (k) { $("#key").value = k; setTimeout(() => detectModels(false), 300); }
}
chat.disable();
renderUpload();

/* ---------------- 执行审阅 ---------------- */
$("#run").onclick = async () => {
  if (blocked() || !files.length) return;
  const selected = [...document.querySelectorAll("#mode input:checked")].map(x => x.dataset.check);
  if (!selected.length) { toast("请至少勾选一个检查维度"); return; }
  if (!chat.value || !$("#key").value.trim()) {
    toast("一般论文逻辑与知识库检查需要填写 API Key 并选择对话模型");
    $("#key").focus();
    return;
  }

  const log = $("#log");
  last = null;
  $("#dlPdf").disabled = true;
  $("#runSummary").innerHTML = "<h3>审阅进行中</h3><p>正在调用所选模型进行逻辑分析与学科知识库对照，完成后显示诊断与修改提示词。</p>";
  $("#papers").innerHTML = "";

  const isTjRun = isTongjiEndpoint(provider || $("#prov").value, $("#base").value.trim());
  const tjPrefs = getTongjiPerkPrefs();
  const promptMode = document.querySelector('input[name="promptMode"]:checked')?.value || "comprehensive";
  const settings = {
    paperType: $("#paperType").value || "general",
    discipline: $("#discipline").value.trim(),
    keepRefs: $("#keepRefs").checked,
    logic: selected.includes("logic"),
    knowledge: selected.includes("knowledge"),
    structure: selected.includes("structure"),
    promptMode,
    model: chat.value,
    campusCompact: isTjRun && tjPrefs.tokenSaver,
    tongjiNormBoost: isTjRun && tjPrefs.normBoost,
  };

  const cli = client(true);
  showUsage({ calls: 0, input: 0, output: 0, cached: 0, embed: 0 });
  $("#costV").textContent = "…";
  $("#costS").textContent = "运行中，实时统计";
  log.style.color = "";

  let completed = false, failure = null;
  let batch = [], partialNote = "";
  runAbort = new AbortController();
  lockDetection(true);
  const say = async m => { log.textContent = "审阅中 · " + m; setProgress(progressValue, m); await tick(); };

  try {
    const docs = [], failures = [];
    for (let i = 0; i < files.length; i++) {
      runAbort.signal.throwIfAborted();
      const f = files[i];
      await say(`解析文件 ${i + 1}/${files.length}：${f.name}`);
      try { docs.push(await readDoc(f, settings.keepRefs)); }
      catch (e) { failures.push({ name: f.name, message: e.message }); }
      setProgress(5 + 20 * (i + 1) / files.length, `已解析 ${i + 1}/${files.length} 篇论文`);
    }
    for (const d of docs) if (d.sentences.length < 3) toast(`${d.name} 提取出的文字极少，可能是扫描版图片 PDF`);

    const baseTime = Date.now();
    for (let i = 0; i < docs.length; i++) {
      const beforeUsage = { ...cli.usage };
      const basePct = 25 + 65 * (i / docs.length);
      const spanPct = 65 / docs.length;
      const startedAt = Date.now();
      let streamState = { phase: "waiting", reasoningChars: 0, contentChars: 0 };
      const updateLiveStatus = () => {
        const sec = Math.max(1, Math.round((Date.now() - startedAt) / 1000));
        if (streamState.phase === "waiting" || streamState.phase === "connected") {
          const waitCreep = Math.min(spanPct * 0.14, (sec / 45) * spanPct * 0.14);
          const linked = streamState.phase === "connected";
          const slow = sec > 120 ? "（已超过 2 分钟无任何输出：网关可能排队或模型预填充中，可点“取消”后换用「同济推荐」极速模型重试）" : "";
          const msg = linked
            ? `已连接 ${settings.model}，网关已开始回包（${streamState.chunks || 0} 个空心跳块），等待首个输出字符（${sec}s）${slow}…`
            : `正在等待 ${settings.model} 首字响应（已等待 ${sec}s · 长文预填充或推理模型排队可能较慢）${slow}…`;
          log.textContent = "审阅中 · " + msg;
          setProgress(basePct + waitCreep, msg);
        } else if (streamState.phase === "thinking") {
          const thinkRatio = Math.min(0.45, 0.14 + (streamState.reasoningChars / 4500) * 0.31);
          const msg = `模型正在深度思考推理（${i + 1}/${docs.length}）· 已思考 ${fmtN(streamState.reasoningChars)} 字（${sec}s）…`;
          log.textContent = "审阅中 · " + msg;
          setProgress(basePct + spanPct * thinkRatio, msg);
        } else {
          const genRatio = Math.min(0.95, 0.45 + (streamState.contentChars / 3200) * 0.50);
          const msg = `正在接收诊断与修改建议（${i + 1}/${docs.length}）· 已生成 ${fmtN(streamState.contentChars)} 字（${sec}s）…`;
          log.textContent = "审阅中 · " + msg;
          setProgress(basePct + spanPct * genRatio, msg);
        }
      };
      setProgress(basePct, `正在向 ${settings.model} 发送论文：${docs[i].name}…`);
      const hb = setInterval(updateLiveStatus, 1000);
      let rev = null;
      try {
        rev = await reviewGeneralPaper(docs[i], cli, {
          ...settings,
          signal: runAbort.signal,
          onCampusSaving: stat => tjPerks.showSavedStats(stat),
          onProgress: st => {
            streamState = st;
            updateLiveStatus();
          },
        }, E.locateQuote);
      } catch (e) {
        if (e?.userCancelled || runAbort?.signal?.aborted) throw e;
        failures.push({ name: docs[i].name, message: e.message });
        toast(`${docs[i].name} 审阅失败：${e.message}`);
      } finally {
        clearInterval(hb);
      }
      if (!rev) {
        setProgress(basePct + spanPct, `${docs[i].name} 审阅失败，继续下一篇…`);
        continue;
      }
      // 每篇论文独立成一条查询记录，完成即存。runTime 倒序分配，使历史列表中同批次按上传顺序排列
      const paperUsage = Object.fromEntries(Object.entries(cli.usage).map(([key, value]) => [key, value - (beforeUsage[key] || 0)]));
      const rec = {
        runTime: baseTime + (docs.length - 1 - i),
        batchId: String(baseTime),
        batchIndex: i + 1,
        batchSize: files.length,
        docs: [docs[i]],
        reviews: [rev],
        prompts: [buildGeneralPrompt(docs[i], rev, settings)],
        customPrompts: {},
        settings,
        accountText: `本篇 ${paperUsage.calls} 次响应 · 输入 ${paperUsage.input} · 输出 ${paperUsage.output} tokens${paperUsage.unreported ? "（部分用量未返回）" : "（以接口返回为准）"}`,
        usage: paperUsage,
      };
      batch.push(rec);
      await saveHistory(rec);
      setProgress(basePct + spanPct, `已完成审阅：${docs[i].name}`);
    }
    if (!batch.length) throw new Error(failures[0]?.message || "所有论文均审阅失败");
    if (failures.length) partialNote = `已完成 ${batch.length}/${files.length} 篇，失败：${failures.map(f => f.name).join("、")}（${failures[0].message}）`;

    setProgress(94, "正在整理诊断报告与修改提示词…");
    await refreshBalance(true);
    setProgress(100, partialNote || "全部论文检查与提示词生成已完成");
    completed = true;
  } catch (e) {
    failure = runAbort?.signal.aborted ? "已取消本次检查" : e.message;
    last = null;
    $("#runSummary").textContent = "本次检查未完成：" + e.message;
    console.error(e);
  } finally {
    runAbort = null;
    lockDetection(false);
    renderUpload();
    if (batch.length) presentBatch(batch);
    if (completed) {
      log.textContent = partialNote || "检查完成";
      $("#progressState").textContent = partialNote ? "部分完成" : "检查完成";
    } else {
      $("#progressState").textContent = "检查未完成，可重试";
      $("#runProgress").classList.add("failed");
      setProgress(progressValue, failure || "检查未完成");
      log.textContent = "出错：" + (failure || "检查未完成");
      log.style.color = "var(--magenta)";
      $("#dlPdf").disabled = true;
    }
  }
};

/* ---------------- 渲染结果 ---------------- */
function toneOf(score) {
  if (score == null) return "warn";
  return score >= 82 ? "good" : score >= 68 ? "warn" : "bad";
}
function gradeOf(score) {
  if (score >= 86) return "论证扎实 · 细节打磨";
  if (score >= 75) return "框架完整 · 局部需补强";
  if (score >= 62) return "存在明显逻辑或专业短板";
  return "核心链条亟待系统重构";
}

function renderScoreBoard(rev) {
  const ov = rev.scores.overall;
  const dims = [
    ["逻辑严密性", rev.scores.logic, "论点-论据闭环、因果推导与前后一致性"],
    ["学科知识契合度", rev.scores.knowledge, "理论概念、公式前提、方法与领域规范"],
    ["结构与表达规范", rev.scores.structure, "摘要要素、研究缺口提炼与学术行文"],
  ].filter(([, v]) => v != null);

  return `<div class="readiness-board">
    <div class="rd-top">
      <div class="rd-score-box">
        <div class="rd-ring" data-tone="${toneOf(ov)}" style="--pct:${ov}">
          <div class="rd-ring-inner"><b>${ov}</b><small>/ 100</small></div>
        </div>
        <div class="rd-grade-meta">
          <div class="rd-kicker">${esc(rev.detectedField)}</div>
          <h4>${gradeOf(ov)}</h4>
          <p>${esc(rev.overallAssessment)}</p>
        </div>
      </div>
      <div class="rd-dims">
        ${dims.map(([label, val, hint]) => `<div class="rd-dim" data-tone="${toneOf(val)}">
          <div class="rd-dim-hd"><span>${esc(label)}</span><b>${val}</b></div>
          <div class="rd-bar"><i style="width:${val}%"></i></div>
          <small>${esc(hint)}</small>
        </div>`).join("")}
      </div>
    </div>
    ${rev.strengths?.length ? `<div class="rd-pillars">${rev.strengths.map(s => `<span class="pillar-chip" data-status="ok"><i>✓</i> 保留亮点：${esc(s)}</span>`).join("")}</div>` : ""}
    <p class="rd-footnote">${esc(reviewScope(rev))}</p>
  </div>`;
}

function renderIssueGroup(title, hint, items, kind) {
  if (items === null) return "";
  return `<section class="paper-audits">
    <h4>${esc(title)}（${items.length} 项）</h4>
    <p class="hint">${esc(hint)}</p>
    ${items.length ? items.map(it => `<article class="sent">
      <div class="issue-badges">
        <span class="issue-tag sev-${it.severity}">${esc(it.severityLabel)}</span>
        <span class="issue-tag">${esc(it.category)}</span>
        <span class="issue-tag">位置：${esc(it.section)}</span>
        ${kind === "knowledge" ? `<span class="issue-tag cert">${esc(it.certainty)}</span>` : ""}
      </div>
      ${it.located ? `<blockquote>${esc(it.quote)}</blockquote>` : ""}
      ${kind === "knowledge" ? `<div class="kb-basis"><b>学科知识库依据：</b>${esc(it.knowledgeBasis)}</div>` : ""}
      <p><b>问题分析：</b>${esc(it.issue)}</p>
      <p class="issue-fix"><b>修改建议：</b>${esc(it.fix)}</p>
    </article>`).join("") : '<p class="none">本维度未检出明显风险项。</p>'}
  </section>`;
}

function paperCard(r, k) {
  const doc = r.docs[k], rev = r.reviews[k], p = r.prompts[k];
  const curMode = r.paperModes?.[k] || r.settings.promptMode || "comprehensive";
  return `<section class="card paper" data-k="${k}">
    <h3>${esc(doc.name)}</h3>
    <div class="meta">${doc.nWords} 词 · ${doc.sentences.length} 句 · 识别学科：${esc(rev.detectedField)}</div>
    ${renderScoreBoard(rev)}
    ${renderIssueGroup("一、论证与推导逻辑检查", "聚焦前提与结论闭环、因果跳跃、推导缺步、证据支撑度及前后一致性；引文均经原文核验定位。", rev.logicIssues, "logic")}
    ${renderIssueGroup("二、学科与引文", "结合所调用模型自身的学科理论、公式/定理适用前提、实验与实证规范及领域共识给出专业诊断；标为“高风险待核实”的条目请结合原始文献或实测数据复核。", rev.knowledgeIssues, "knowledge")}
    ${renderIssueGroup("三、学术结构与表达规范", "聚焦摘要信息完备度、引言研究缺口提炼、章节衔接及学术行文规范。", rev.structureIssues, "structure")}
    <div class="pane on" data-p="prompt">
      <div class="prompt-toolbar">
        <div class="prompt-modes" role="radiogroup" aria-label="切换修改提示词侧重">
          ${GENERAL_PROMPT_MODES.map(m => `<button type="button" class="prompt-mode-pill${m.id === curMode ? " on" : ""}" data-pm="${m.id}" title="${esc(m.desc)}">${esc(m.label)}</button>`).join("")}
        </div>
        <div class="acts" style="margin-bottom:0">
          <button class="btn sm cp">复制提示词</button>
          <button class="btn sm dl">下载 .md</button>
        </div>
      </div>
      <textarea class="prompt" readonly>${esc(p)}</textarea>
    </div>
  </section>`;
}

function summaryPanel(r) {
  const s = r.settings;
  const dims = [s.logic && "逻辑检查", s.knowledge && "学科与引文", s.structure && "结构与表达"].filter(Boolean).join(" + ");
  const modeLabel = GENERAL_PROMPT_MODES.find(m => m.id === s.promptMode)?.label || "全面深度修稿";
  return `<h3>本次检查参数</h3><dl class="summary-grid">${Object.entries({
    "被检论文": r.docs.length + " 篇",
    "论文类型": PAPER_TYPES[s.paperType]?.label || "通用学术论文",
    "学科提示": s.discipline || "模型自动识别",
    "检查维度": dims,
    "参考文献": s.keepRefs ? "纳入审阅" : "已截断忽略",
    "调用模型": s.model,
    "本篇用量": r.usage ? r.accountText : "旧记录未单独计量",
    "默认提示词模式": modeLabel,
  }).map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join("")}</dl>`;
}

function renderBatchTabs() {
  const box = $("#batchTabs");
  if (!box) return;
  if (currentBatch.length < 2) { box.hidden = true; box.innerHTML = ""; return; }
  const curId = last?.runTime;
  box.hidden = false;
  box.innerHTML = `<span class="bt-label">本次共 ${currentBatch.length} 篇，已拆为独立查询结果，点击切换查看：</span>` + currentBatch.map((rec, i) => {
    const sc = rec.reviews?.[0]?.scores?.overall;
    return `<button type="button" class="bt-tab${rec.runTime === curId ? " on" : ""}" data-bt="${i}" title="${esc(rec.docs[0].name)}"><span class="bt-no">${rec.batchIndex}/${rec.batchSize}</span><span class="bt-name">${esc(rec.docs[0].name)}</span>${sc != null ? `<b>${sc}</b>` : ""}</button>`;
  }).join("");
  box.querySelectorAll("[data-bt]").forEach(b => b.onclick = () => {
    last = currentBatch[+b.dataset.bt];
    renderBatchTabs();
    showResults(last, { scroll: false });
  });
}
function presentBatch(batch) {
  currentBatch = batch;
  last = batch[0];
  renderBatchTabs();
  showResults(last);
}

function showResults(r, opts = {}) {
  const banner = $("#histBanner");
  if (banner) {
    banner.hidden = !r.fromHistory;
    if (r.fromHistory) banner.textContent = `正在查看 ${fmtTime(r.fromHistory)} 的历史检查记录${r.batchSize > 1 ? `（同批次第 ${r.batchIndex}/${r.batchSize} 篇，其他篇在下方“最近查询”中切换）` : ""}。账户余额显示的是当前实时状态。`;
  }
  const rid = r.fromHistory || r.runTime;
  document.querySelectorAll(".hist-item").forEach(el => el.classList.toggle("current", +el.dataset.time === rid));
  $("#dlPdf").disabled = false;
  $("#results").style.display = "block";
  $("#runSummary").innerHTML = summaryPanel(r);
  $("#papers").innerHTML = r.docs.map((_, k) => paperCard(r, k)).join("");

  document.querySelectorAll(".paper").forEach(card => {
    const k = +card.dataset.k;
    card.querySelector(".cp").onclick = () => copy(r.prompts[k]);
    card.querySelector(".dl").onclick = () => download(`${r.docs[k].name}_修改提示词.md`, r.prompts[k], "text/markdown");
    card.querySelectorAll("[data-pm]").forEach(btn => btn.onclick = () => {
      const nextMode = btn.dataset.pm;
      r.paperModes = r.paperModes || {};
      r.paperModes[k] = nextMode;
      const rebuilt = buildGeneralPrompt(r.docs[k], r.reviews[k], { ...r.settings, promptMode: nextMode });
      r.prompts[k] = rebuilt;
      card.querySelectorAll("[data-pm]").forEach(x => x.classList.toggle("on", x === btn));
      card.querySelector("textarea.prompt").value = rebuilt;
      syncPromptToHistory(k, rebuilt, r.fromHistory || r.runTime);
      toast(`已切换为「${btn.textContent}」提示词`);
    });
  });

  window.dispatchEvent(new CustomEvent("papersim:results", { detail: { runId: r.fromHistory || r.runTime, fromHistory: !!r.fromHistory } }));
  if (opts.scroll !== false) requestAnimationFrame(() => $("#results").scrollIntoView({ behavior: "instant", block: "start" }));
}

/* ---------------- 复制与多格式导出 ---------------- */
async function copy(t) {
  try { await navigator.clipboard.writeText(t); }
  catch {
    const x = document.createElement("textarea");
    x.value = t; document.body.appendChild(x); x.select(); document.execCommand("copy"); x.remove();
  }
  toast("已复制到剪贴板");
}
function download(name, content, type) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([content], { type: type + ";charset=utf-8" }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
const stamp = () => new Date().toISOString().slice(0, 16).replace(/[-:T]/g, "");

$("#dlPrompts").onclick = () => {
  if (!last) return;
  const group = currentBatch.length > 1 && currentBatch.includes(last) ? currentBatch : [last];
  download(`papersim_一般论文修改提示词_${stamp()}.md`, group.flatMap(r => r.prompts).join("\n\n---\n\n"), "text/markdown");
};
$("#dlJson").onclick = () => {
  if (!last) return;
  const out = last.docs.map((d, i) => ({
    name: d.name,
    words: d.nWords,
    sentences: d.sentences.length,
    settings: last.settings,
    review: last.reviews[i],
    prompt: last.prompts[i],
    usage: last.usage,
  }));
  download(`papersim_general_${stamp()}.json`, JSON.stringify(out, null, 2), "application/json");
};
$("#dlReport").onclick = () => {
  if (!last) return;
  const css = [...document.styleSheets].map(s => { try { return [...s.cssRules].map(r => r.cssText).join("\n"); } catch { return ""; } }).join("\n");
  const body = staticReportBody(summaryPanel(last) + `<section class="card"><h3>账户与用量</h3><pre>${esc(last.accountText || "")}</pre></section>` + last.docs.map((_, k) => paperCard(last, k)).join(""));
  const html = `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"><title>papersim 一般论文审阅报告</title><style>${css}
    .wrap{margin:0 auto!important;max-width:1200px}.prompt-modes{display:none}textarea.prompt{height:auto;min-height:360px}</style></head>
    <body><div class="wrap"><header><h1>papersim · 一般论文审阅报告</h1><span>${new Date().toLocaleString()}</span></header>${body}</div></body></html>`;
  download(`papersim_一般论文报告_${stamp()}.html`, html, "text/html");
};

function pdfBlocks(r) {
  const blocks = [{ heading: true, text: "一般论文逻辑与学科知识库审阅报告" }, { heading: true, text: "本次检查参数" }];
  const summary = document.createElement("div");
  summary.innerHTML = summaryPanel(r);
  summary.querySelectorAll(".summary-grid > div").forEach(el => blocks.push({ text: el.querySelector("dt").textContent + "：" + el.querySelector("dd").textContent }));
  r.docs.forEach((doc, i) => {
    const rev = r.reviews[i];
    blocks.push(
      { heading: true, text: `${i + 1}. ${doc.name}（${rev.detectedField}）` },
      { text: `综合评分 ${rev.scores.overall}/100 · 逻辑 ${rev.scores.logic ?? "—"} · 学科知识 ${rev.scores.knowledge ?? "—"} · 结构 ${rev.scores.structure ?? "—"}` },
      { text: reviewScope(rev) },
      { text: `总体诊断：${rev.overallAssessment}` },
    );
    for (const [arr, label, isKnow] of [[rev.logicIssues, "论证与推导逻辑问题", false], [rev.knowledgeIssues, "学科与引文", true], [rev.structureIssues, "学术结构与表达规范", false]]) {
      if (!arr) continue;
      blocks.push({ heading: true, text: `${label}（${arr.length} 项）` });
      if (!arr.length) blocks.push({ text: "未检出明显问题。" });
      arr.forEach(it => blocks.push({
        text: `[${it.severityLabel} · ${it.category}${isKnow ? " · " + it.certainty : ""}] 位置：${it.section}`
          + (it.located ? `\n原文：${it.quote}` : "")
          + (isKnow ? `\n知识库依据：${it.knowledgeBasis}` : "")
          + `\n问题：${it.issue}\n建议：${it.fix}`,
      }));
    }
    blocks.push({ heading: true, text: "专项修改提示词" }, { text: r.prompts[i] });
  });
  return blocks;
}
$("#dlPdf").onclick = async () => {
  if (!last) return;
  const btn = $("#dlPdf"), blocks = pdfBlocks(last);
  btn.disabled = true;
  try {
    btn.textContent = "正在生成 PDF…";
    const blob = await reportPdf(blocks, n => { btn.textContent = `正在生成 PDF · ${n} 页`; });
    const url = URL.createObjectURL(blob), a = document.createElement("a");
    a.href = url; a.download = `papersim_一般论文报告_${stamp()}.pdf`; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    toast("PDF 已生成，正在下载");
  } catch (e) {
    toast("PDF 导出失败：" + e.message);
    console.error(e);
  } finally {
    btn.textContent = "一键下载 PDF 报告 ↓";
    btn.disabled = !last;
  }
};

/* ---------------- 本地历史记录（独立 IndexedDB 库） ---------------- */
const HIST_MAX = 10;
const fmtTime = t => { const d = new Date(t); return `${d.getMonth() + 1}月${d.getDate()}日 ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`; };
const idbReq = r => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
let histDbPromise = null;
function histDb() {
  if (!histDbPromise) histDbPromise = new Promise((res, rej) => {
    if (!window.indexedDB) return rej(new Error("当前浏览器不支持本地保存"));
    const r = indexedDB.open("papersim-general-history", 1);
    r.onupgradeneeded = () => r.result.createObjectStore("runs", { keyPath: "id", autoIncrement: true });
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
  return histDbPromise;
}
async function histStore(mode) { return (await histDb()).transaction("runs", mode).objectStore("runs"); }
async function histAll() { return (await idbReq((await histStore("readonly")).getAll())).sort((a, b) => b.time - a.time); }

function toRecord(r) {
  return {
    time: r.runTime || Date.now(),
    batchId: r.batchId || null,
    batchIndex: r.batchIndex || 1,
    batchSize: r.batchSize || 1,
    settings: r.settings,
    accountText: r.accountText || "",
    usage: r.usage,
    docs: r.docs.map(d => ({ name: d.name, text: d.text, sentences: d.sentences, nWords: d.nWords })),
    reviews: r.reviews,
    prompts: r.prompts,
    paperModes: r.paperModes || {},
  };
}
async function saveHistory(r) {
  try {
    const rec = JSON.parse(JSON.stringify(toRecord(r)));
    await idbReq((await histStore("readwrite")).add(rec));
    const all = await histAll();
    for (const old of all.slice(HIST_MAX)) await idbReq((await histStore("readwrite")).delete(old.id));
  } catch (e) { console.error("保存历史记录失败", e); }
  renderHistory();
}
async function syncPromptToHistory(index, newPrompt, runId) {
  if (!runId) return;
  try {
    const all = await histAll();
    const rec = all.find(x => x.time === runId);
    if (rec && rec.prompts && index < rec.prompts.length) {
      rec.prompts[index] = newPrompt;
      if (last?.paperModes) rec.paperModes = { ...last.paperModes };
      await idbReq((await histStore("readwrite")).put(rec));
    }
  } catch (err) { console.error("同步更新历史提示词失败", err); }
}

async function renderHistory() {
  const box = $("#histList");
  if (!box) return;
  let all;
  try { all = await histAll(); }
  catch (e) { box.innerHTML = `<p class="none">${esc(e.message)}，无法保存历史记录。</p>`; return; }
  $("#histClear").hidden = !all.length;
  if (!all.length) { box.innerHTML = '<p class="none">还没有一般论文检查记录。完成一次检查后会自动保存在这里。</p>'; return; }
  box.innerHTML = all.map(rec => {
    const rows = rec.docs.slice(0, 4).map((d, i) => {
      const rv = rec.reviews?.[i];
      const bits = [
        rv ? `综合 <b>${rv.scores.overall}</b>` : "",
        rv?.logicIssues ? `逻辑 <b>${rv.logicIssues.length}</b> 处` : "",
        rv?.knowledgeIssues ? `知识库 <b>${rv.knowledgeIssues.length}</b> 处` : "",
        rv?.detectedField ? esc(rv.detectedField) : "",
      ].filter(Boolean).join("　");
      return `<li><span class="hist-name">${esc(d.name)}</span><span class="hist-m">${bits || "—"}</span></li>`;
    }).join("") + (rec.docs.length > 4 ? `<li class="hist-more">另有 ${rec.docs.length - 4} 篇</li>` : "");
    return `<article class="hist-item${last?.fromHistory === rec.time ? " current" : ""}" data-time="${rec.time}">
      <div class="hist-top"><b>${fmtTime(rec.time)}</b>${rec.batchSize > 1 ? `<span class="hist-batch">批次 ${rec.batchIndex}/${rec.batchSize}</span>` : ""}<span>${rec.docs.length} 篇 · ${esc(rec.settings?.model || "—")}</span>
        <span class="hist-acts"><button class="btn sm" data-view="${rec.id}">查看</button><button class="btn sm ghost" data-del="${rec.id}">删除</button></span></div>
      <ul>${rows}</ul></article>`;
  }).join("");
  box.querySelectorAll("[data-view]").forEach(b => b.onclick = () => viewHistory(+b.dataset.view));
  box.querySelectorAll("[data-del]").forEach(b => b.onclick = async () => { await idbReq((await histStore("readwrite")).delete(+b.dataset.del)); renderHistory(); });
}
async function viewHistory(id) {
  if (detecting) { toast("审阅进行中，完成后再查看历史"); return; }
  const rec = await idbReq((await histStore("readonly")).get(id));
  if (!rec) { renderHistory(); return; }
  last = { ...rec, fromHistory: rec.time };
  currentBatch = [];
  renderBatchTabs();
  showResults(last);
}
$("#histClear").onclick = async e => {
  const b = e.currentTarget;
  if (!b.dataset.armed) {
    b.dataset.armed = "1";
    b.textContent = "再点一次确认清空";
    setTimeout(() => { delete b.dataset.armed; b.textContent = "清空历史"; }, 3000);
    return;
  }
  delete b.dataset.armed;
  b.textContent = "清空历史";
  await idbReq((await histStore("readwrite")).clear());
  renderHistory();
  toast("历史记录已清空");
};

window.addEventListener("papersim:prompt-updated", e => {
  const { index, content: newPrompt, runId } = e.detail || {};
  if (last && typeof index === "number" && last.prompts && index < last.prompts.length) {
    last.prompts[index] = newPrompt;
  }
  syncPromptToHistory(index, newPrompt, runId);
});

renderHistory();


setupDesk(addFiles);
