// 两个页面共用上传操作和示例，沿用各自的文件校验和检测流程。
const general = document.body.dataset.siteMode === "general";
const one = selector => document.querySelector(selector);

function illustration() {
  // 等距采样的曲面网格与书页线稿
  const paths = [];
  if (general) {
    for (let i = 0; i < 12; i++) {
      const y = 31 + i * 3;
      paths.push(`M32 ${y} Q114 ${y - 33 + i} 190 ${y + 27} Q257 ${y - 33 + i} 348 ${y} l-28 72 Q259 ${y + 52} 190 ${y + 92} Q120 ${y + 52} 60 ${y + 72} Z`);
    }
    paths.push("M190 58v98 M76 32q50 -9 92 19 M83 40q38 -5 79 15 M220 52q48 -28 90 -19 M224 58q44 -24 80 -17");
  } else {
    const point = (x,y) => {
      const z = 78*Math.exp(-((x-.58)**2+(y-.45)**2)*14) + 36*Math.exp(-((x-.19)**2+(y-.7)**2)*27);
      return `${(9+x*265+y*103).toFixed(1)},${(101+63*y-40*x-z).toFixed(1)}`;
    };
    for (const swap of [false,true]) {
      for (let i=0; i<=24; i++) {
        paths.push("M"+Array.from({length:49},(_,j)=>swap ? point(i/24,j/48) : point(j/48,i/24)).join(" "));
      }
    }
  }
  one(".engraving").innerHTML = `<svg viewBox="0 0 390 175" fill="none" stroke="currentColor" stroke-width=".9"><path d="${paths.join(" ")}"/></svg>`;
}

const example = general ? `
  <h3>课程报告 · 引文与时序</h3>
  <blockquote>刘备以未施恩于民推辞，诸葛亮随即劝他继承汉统。</blockquote>
  <p>“随即”把两次谈话写成了一次。《三国演义》第八十回中，诸葛亮先以汉室血统劝进，三日后刘备才谈到未施恩于民。</p>
  <h3>可以这样改</h3>
  <p>诸葛亮以延续汉统为由劝进。三日后，刘备又以自己尚未施恩于民为由推辞。</p>
  <p>核对所用版本的回目和页码。讨论小说叙事时，区分人物听到的传闻和史实。</p>` : `
  <h3>结果讨论 · 措辞与适用范围</h3>
  <blockquote>本结果仅供参考，不能保证准确，仅在需求固定时成立。</blockquote>
  <p>“仅供参考”和“不能保证准确”没有说明误差来自哪里。“需求固定”决定了结论的适用范围，应当保留。</p>
  <h3>可以这样改</h3>
  <p>在需求固定的条件下，模型给出了各站点的调度量。需求变化对调度量的影响仍需检验。</p>
  <p>若已有敏感性分析，补上对应的参数范围和结果。尚未做过的实验不要写成结论。</p>`;

export function setupDesk(add) {
  illustration();
  const resultLinks = document.querySelectorAll('a[href="#results"]');
  const syncResults = () => {
    const visible = !!one("#papers .paper");
    one("#results").classList.toggle("has-report", visible);
    resultLinks.forEach(link => { link.hidden = !visible; });
  };
  syncResults();
  new MutationObserver(syncResults).observe(one("#papers"), { childList:true });
  window.addEventListener("papersim:results", syncResults);
  const dlg = document.createElement("dialog");
  dlg.className = "desk-dialog";
  dlg.setAttribute("aria-labelledby", "deskTitle");
  document.body.append(dlg);
  let serial = 0;
  function open(paste) {
    if (one("#run").dataset.busy) return;
    dlg.innerHTML = `<form>
      <div class="upload-heading"><h2 id="deskTitle">${paste ? "粘贴正文" : "审阅示例"}</h2>
      <button type="button" aria-label="关闭" class="btn sm">关闭</button></div>
      ${paste ? `<label>论文名称（选填）<input type="text" maxlength="90" placeholder="未命名稿件"></label>
        <label>正文<textarea required rows="9" placeholder="可粘贴摘要、单个章节或全文"></textarea></label>
        <p class="count" aria-live="polite"></p><button class="btn primary" disabled>添加到待检论文</button>`
        : `<small>示例仅供阅读，不会调用模型</small>${example}`}
      </form>`;
    dlg.querySelector("button").onclick = () => dlg.close();
    if (paste) {
      const area = dlg.querySelector("textarea");
      area.oninput = () => {
        const n = area.value.trim().length;
        dlg.querySelector(".count").textContent = `${n.toLocaleString()} 字符 · 以 TXT 加入，原文件不受影响`;
        dlg.querySelector(".primary").disabled = !n;
      };
      area.oninput();
      dlg.querySelector("form").onsubmit = e => {
        e.preventDefault();
        if (!area.value.trim()) return;
        const base = dlg.querySelector("input").value.trim().replace(/[\\/]/g,"-") || "粘贴稿件 " + (++serial);
        const existing = new Set([...document.querySelectorAll("#upload .fn")].map(el => el.textContent));
        let title = base;
        for (let i = 2; existing.has(title + ".txt"); i++) title = base + " (" + i + ")";
        add([new File([area.value.trim()], title + ".txt", {type:"text/plain"})]);
        dlg.close();
      };
    }
    dlg.showModal();
    dlg.querySelector("textarea")?.focus();
  }
  one("[data-example]").onclick = () => open(false);
  one("[data-paste]").onclick = () => open(true);
  dlg.onclose = () => dlg.replaceChildren();

  document.querySelectorAll(".zone").forEach(zone => {
    zone.setAttribute("aria-label", "选择文件 · " + zone.querySelector(".zt").textContent);
    zone.addEventListener("keydown", e => {
      if (e.target === zone && ["Enter"," "].includes(e.key)) { e.preventDefault(); zone.click(); }
    });
  });
  const help = document.createElement("details");
  help.className = "desk-help";
  help.innerHTML = `<summary>${general ? "评分怎么算？长文会读到哪里？" : "只有一篇能查什么？重复率怎么算？"}</summary>
    ${general ? `<p>逻辑占 42%，学科占 40%，结构占 18%。关闭某项后，其余权重按比例调整。不同设置下的分数不宜直接比较。</p>
    <p>长文默认读约 28,000 字，开头占 44%，中段和结尾各占 28%。需要逐句核对某一章时，可单独粘贴该章。</p>` :
    `<p>一篇就能检查摘要、常见套话和防御性语言。计算重复率需要第二篇文章，可加入比对库。比对范围限于本次添加的文件。</p>
    <p>重复率按逐字重合与相似改写覆盖的词元计算，重叠部分只计一次。赛题原文用于排除共同题干，无法替代比对库。</p>`}
    <p>图片中的文字不会自动识别。公式、表格和多栏排版可能影响提取顺序，请对照原稿核实。</p>`;
  one("#detectionSettings").append(help);
}

export function updateStep(count, canCompare = false) {
  const box = one("#nextStep");
  box.hidden = !count;
  if (!count) return;
  const checked = key => one(`[data-check="${key}"]`)?.checked;
  const paid = general || checked("logic") || checked("hallucination") || checked("polish") ||
    (checked("dup") && one("#oEmbed:enabled:checked")) || (checked("def") && one("#oReview:enabled:checked"));
  const missing = checked("dup") && !canCompare;
  const configured = one("#key").value.trim() && one("#cmChat .cv:not(.disabled) span:not(.ph)");
  const noChecks = !one("#mode input:checked");
  const note = missing ? "计算重复率还需要一篇比对论文。" : noChecks ? "请至少选择一项检查。" :
    paid ? (general ? "每篇单独审阅，按接口用量计费。" : "已选模型检查，可能产生费用。") : "仅本地检测，不调用模型。";
  box.innerHTML = `<span>已添加 ${count} 篇 · ${note}</span>
    ${missing ? '<button class="btn sm" type="button">跳过重复率</button>' :
    noChecks ? '<a href="#detectionSettings">选择检查项 ↓</a>' :
    paid && !configured ? '<a href="#modelSettings">设置模型 ↓</a>' :
    '<button class="btn primary sm" type="button">按当前设置开始</button>'}`;
  const button = box.querySelector("button");
  if (paid && !missing && !noChecks && configured) {
    box.querySelector("span").append(" 当前模型：" + configured.textContent);
  }
  if (button) button.onclick = () => {
    if (missing) {
      one('[data-check="dup"]').click();
      if (!one("#mode input:checked")) one('[data-check="def"]').click();
      box.querySelector("button,a")?.focus();
    } else one("#run").click();
  };
}
