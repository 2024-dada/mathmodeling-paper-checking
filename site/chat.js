// chat.js — AI 流式丝滑对话与提示词进一步优化（支持按检测记录持久化、推理思考折叠与本地转发）
import { net, authHeaders, fetchChatCompatible } from './engine.js?v=review14';
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));

let currentRunId = null;
let chatHistory = [];
let isSending = false;
let pending = null;

function cancelPending() {
  pending?.abort();
  pending = null;
  isSending = false;
  if ($('#chatSend')) $('#chatSend').disabled = false;
}

const isGeneral = () => document.body?.dataset?.siteMode === 'general';
const CHAT_PREFIX = () => isGeneral() ? 'ps_gchat_' : 'ps_chat_';
const CHAT_KEY = id => `${CHAT_PREFIX()}${id}`;

function saveChat() {
  if (!currentRunId) return;
  try {
    const prefix = CHAT_PREFIX();
    localStorage.setItem(CHAT_KEY(currentRunId), JSON.stringify(chatHistory));
    const keys = Object.keys(localStorage).filter(k => k.startsWith(prefix)).sort();
    while (keys.length > 15) localStorage.removeItem(keys.shift());
  } catch (e) {}
}

function loadChat(runId) {
  if (!runId) return [];
  try {
    const raw = localStorage.getItem(CHAT_KEY(runId));
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch (e) { return []; }
}

function getConfig() {
  const key = ($('#key') || {}).value?.trim() || '';
  const base = (($('#base') || {}).value?.trim() || '').replace(/\/$/, '');
  const model = $('#cmChat .cv:not(.disabled) span:not(.ph)')?.textContent.trim() || '';
  return { key, base, model };
}

function getPrompts() {
  const result = [];
  document.querySelectorAll('.paper').forEach(card => {
    const name = card.querySelector('h3')?.textContent?.trim() || `论文 ${(+card.dataset.k) + 1}`;
    const text = card.querySelector('textarea.prompt')?.value?.trim() || '';
    if (text) result.push({ name, text });
  });
  return result;
}

function buildSystem(prompts) {
  const block = prompts.map(p => `## 「${p.name}」优化提示词\n\n${p.text}`).join('\n\n---\n\n');
  if (isGeneral()) {
    return `你是学术论文审阅与修改提示词专家助手。用户已完成一般论文的逻辑与学科知识库检查，系统生成了如下专项修改提示词：\n\n${block}\n\n---\n\n请结合你自身的学科专业知识库与用户的补充要求，进一步探讨问题或定制完善这份修改提示词。保留原文定位、学科知识纠偏依据与不捏造数据/文献的红线要求。如需提供更新后的完整提示词，请使用以下格式：\n\n\`\`\`updated-prompt:论文名称\n完整的更新后提示词\n\`\`\`\n\n用中文回复。`;
  }
  return `你是数学建模论文优化专家助手。用户完成了论文自查，系统生成了如下优化提示词，供把论文内容提交给 AI 进行改写时使用：\n\n${block}\n\n---\n\n根据用户的具体需求，进一步完善优化提示词。默认交付详细、可执行的指导，不直接输出润色后的正文；保留原指导的信息保护、原文定位、31类复核与验收要求。如需提供更新后的完整提示词，请使用以下格式：\n\n\`\`\`updated-prompt:论文名称\n完整的更新后提示词\n\`\`\`\n\n用中文回复。`;
}

function splitThinking(rawContent, extraReasoning = '') {
  let text = String(rawContent ?? '');
  let think = String(extraReasoning ?? '');
  const closed = text.match(/<think>([\s\S]*?)<\/think>/i);
  if (closed) {
    think = (think ? think + '\n' : '') + closed[1].trim();
    text = text.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
  } else if (/<think>/i.test(text)) {
    const idx = text.search(/<think>/i);
    think = (think ? think + '\n' : '') + text.slice(idx + 7).trim();
    text = text.slice(0, idx).trim();
  }
  return { think, text };
}

function parseBubble(content, extraReasoning = '', streaming = false) {
  const { think, text } = splitThinking(content, extraReasoning);
  const blocks = [];
  let html = '';
  if (think) {
    html += `<details class="chat-think"${streaming && !text ? ' open' : ''}><summary>💭 深度思考过程（${think.length} 字）</summary><div>${esc(think)}</div></details>`;
  }
  html += esc(text)
    .replace(/```updated-prompt:([^\n]*)\n([\s\S]*?)```/g, (_, name, code) => {
      const i = blocks.length;
      blocks.push({ name: name.trim(), content: code.trim() });
      return `<div class="chat-updated-block"><div class="chat-updated-title">📋 更新后提示词：${esc(name.trim())}</div><pre>${esc(code.trim())}</pre><div class="chat-apply-row" data-idx="${i}"></div></div>`;
    })
    .replace(/```[\w]*\n?([\s\S]*?)```/g, (_, code) => `<pre>${esc(code)}</pre>`)
    .replace(/`([^`\n]+)`/g, (_, c) => `<code class="chat-code">${esc(c)}</code>`);
  if (streaming && !text && !think) {
    html = '<span style="color:var(--ink3)">正在连接模型流式输出…</span>';
  }
  return { html, blocks };
}

function applyPrompt(name, content) {
  const papers = [...document.querySelectorAll('.paper')];
  const matches = papers.filter(card => card.querySelector('h3')?.textContent.trim() === name);
  if (papers.length > 1 && matches.length !== 1) return false;
  for (const card of papers) {
    const cardName = card.querySelector('h3')?.textContent?.trim() || '';
    const textarea = card.querySelector('textarea.prompt');
    if (!textarea) continue;
    if (papers.length === 1 || cardName === name) {
      textarea.value = content;
      textarea.style.transition = 'border-color .4s';
      textarea.style.borderColor = 'var(--mint)';
      setTimeout(() => { textarea.style.borderColor = ''; }, 2500);
      window.dispatchEvent(new CustomEvent('papersim:prompt-updated', {
        detail: { index: +card.dataset.k, content, runId: currentRunId }
      }));
      return true;
    }
  }
  return false;
}

function hydrateAssistantBubble(div, content, extraReasoning = '', streaming = false) {
  const { html, blocks } = parseBubble(content, extraReasoning, streaming);
  div.innerHTML = html;
  if (!streaming) {
    blocks.forEach((block, i) => {
      const row = div.querySelector(`.chat-apply-row[data-idx="${i}"]`);
      if (!row) return;
      const btn = document.createElement('button');
      btn.className = 'btn sm';
      btn.style.cssText = 'border-color:var(--mint);color:var(--mint)';
      btn.textContent = '✓ 应用到提示词';
      btn.onclick = () => {
        const ok = applyPrompt(block.name, block.content);
        btn.textContent = ok ? '✓ 已应用' : '⚠ 找不到匹配论文';
        btn.disabled = true;
      };
      row.appendChild(btn);
    });
    if (typeof window.renderMathInElement === 'function') {
      try {
        window.renderMathInElement(div, {
          delimiters: [
            { left: '$$', right: '$$', display: true },
            { left: '$', right: '$', display: false },
            { left: '\\(', right: '\\)', display: false },
            { left: '\\[', right: '\\]', display: true },
          ],
          ignoredTags: ['script', 'noscript', 'style', 'textarea', 'pre', 'code'],
          throwOnError: false,
        });
      } catch {}
    }
  }
}

function appendMessage(role, content) {
  const container = $('#chatMessages');
  if (!container) return null;
  const div = document.createElement('div');
  div.className = `chat-bubble chat-${role}`;
  if (role === 'assistant') {
    hydrateAssistantBubble(div, content, '', false);
  } else if (role === 'error') {
    div.className = 'chat-bubble chat-error';
    div.textContent = content;
  } else {
    div.innerHTML = esc(content).replace(/\n/g, '<br>');
  }
  container.appendChild(div);
  container.scrollTop = container.scrollHeight;
  return div;
}

async function send() {
  if (isSending) return;
  const input = $('#chatInput');
  const status = $('#chatStatus');
  const userText = (input?.value || '').trim();
  if (!userText) return;
  const { key, base, model } = getConfig();
  if (!key || !model || !base) {
    if (status) status.textContent = '请先填写 API Key 并选择模型';
    return;
  }
  const prompts = getPrompts();
  if (!prompts.length) {
    if (status) status.textContent = '请先完成检查，生成优化提示词后再交流';
    return;
  }
  const controller = new AbortController();
  pending = controller;
  const question = { role: 'user', content: userText };
  const recent = chatHistory.filter(m => ['user', 'assistant'].includes(m.role)).slice(-8)
    .map(m => m.role === 'assistant' ? { role: m.role, content: m.content.replace(/<think>[\s\S]*?<\/think>/gi, '').trim() } : m);
  const messages = [{ role: 'system', content: buildSystem(prompts) }, ...recent, question];
  appendMessage('user', userText);
  if (input) input.value = '';
  isSending = true;
  const sendBtn = $('#chatSend');
  if (sendBtn) sendBtn.disabled = true;
  if (status) status.textContent = 'AI 正在流式回复…';

  const container = $('#chatMessages');
  const liveBubble = appendMessage('assistant', '');
  if (liveBubble) hydrateAssistantBubble(liveBubble, '', '', true);

  try {
    const headers = authHeaders(base, key);
    const useStream = !net.proxied;
    const resp = await fetchChatCompatible((...args) => net.fetch(...args), `${base}/chat/completions`, { method: 'POST', headers, signal: controller.signal }, { model, temperature: 0.4, messages, ...(useStream ? { stream: true } : {}) });
    if (!resp.ok) { const t = await resp.text(); throw new Error(`API ${resp.status}: ${t.slice(0, 200)}`); }

    const ctype = (resp.headers?.get?.('content-type') || '').toLowerCase();
    let reply = '', reasoning = '';

    if (!useStream || !resp.body || ctype.includes('application/json')) {
      const data = await resp.json();
      const msg = data.choices?.[0]?.message || {};
      reply = msg.content || '（无回复）';
      reasoning = msg.reasoning_content || '';
    } else {
      const reader = resp.body.getReader();
      const decoder = new TextDecoder();
      let buf = '', rafPending = false;
      const schedulePaint = () => {
        if (rafPending || !liveBubble) return;
        rafPending = true;
        requestAnimationFrame(() => {
          if (pending !== controller) return;
          rafPending = false;
          hydrateAssistantBubble(liveBubble, reply, reasoning, true);
          if (container) container.scrollTop = container.scrollHeight;
        });
      };
      const consume = line => {
        const tr = line.trim();
        if (!tr.startsWith('data:')) return;
        const payload = tr.slice(5).trim();
        if (!payload || payload === '[DONE]') return;
        try {
          const j = JSON.parse(payload);
          const d = j.choices?.[0]?.delta || j.choices?.[0]?.message || {};
          if (typeof d.reasoning_content === 'string') reasoning += d.reasoning_content;
          if (typeof d.content === 'string') reply += d.content;
          schedulePaint();
        } catch {}
      };
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        let nl;
        while ((nl = buf.indexOf('\n')) >= 0) {
          consume(buf.slice(0, nl));
          buf = buf.slice(nl + 1);
        }
      }
      buf += decoder.decode();
      if (buf.trim()) buf.split('\n').forEach(consume);
      if (!reply && !reasoning) reply = '（无回复）';
    }

    const stored = reasoning && !/<think>/i.test(reply) ? `<think>${reasoning}</think>\n${reply}` : reply;
    if (pending !== controller) return;
    const answer = reply.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
    if (!answer || answer === '（无回复）') throw new Error('接口未返回回答');
    chatHistory.push(question, { role: 'assistant', content: answer });
    if (liveBubble) hydrateAssistantBubble(liveBubble, stored, '', false);
    if (container) container.scrollTop = container.scrollHeight;
    saveChat();
    if (status) status.textContent = '';
  } catch (e) {
    if (pending !== controller) return;
    if (liveBubble) liveBubble.remove();
    if (input && !input.value) input.value = userText;
    appendMessage('error', '发送失败：' + e.message);
    if (status) status.textContent = '';
  } finally {
    if (pending === controller) {
      pending = null;
      isSending = false;
      if (sendBtn) sendBtn.disabled = false;
    }
  }
}

function openChatForRun(runId) {
  const section = $('#chatSection');
  if (!section) return;
  section.style.display = 'block';
  const navChat = $('#navChat');
  if (navChat) navChat.hidden = false;
  cancelPending();
  if ($('#chatInput')) $('#chatInput').value = '';
  currentRunId = runId || null;
  chatHistory = loadChat(currentRunId);
  const msgs = $('#chatMessages');
  if (msgs) {
    msgs.innerHTML = '';
    chatHistory.forEach(m => {
      if (m.role === 'user' || m.role === 'assistant') appendMessage(m.role, m.content);
    });
  }
  const st = $('#chatStatus');
  if (st) st.textContent = '';
  const info = $('#chatModelInfo');
  if (info) { const { model } = getConfig(); info.textContent = model ? `模型：${model}` : '未选择模型'; }
}

window.addEventListener('papersim:results', e => {
  openChatForRun(e.detail?.runId);
});

window.addEventListener('papersim:run-start', () => {
  cancelPending();
  saveChat();
  currentRunId = null;
  chatHistory = [];
  const section = $('#chatSection');
  if (section) section.style.display = 'none';
  const navChat = $('#navChat');
  if (navChat) navChat.hidden = true;
  if ($('#chatMessages')) $('#chatMessages').innerHTML = '';
  if ($('#chatInput')) $('#chatInput').value = '';
  if ($('#chatStatus')) $('#chatStatus').textContent = '';
});

const initChat = () => {
  document.getElementById('chatSend')?.addEventListener('click', send);
  document.getElementById('chatInput')?.addEventListener('keydown', e => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); send(); }
  });
};
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initChat);
else initChat();

