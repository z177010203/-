/**
 * 职鲸 v5 Service Worker
 * 直接调用 LLM API（无需后端服务/公网穿透）
 * 职责：AI API 代理、JSON 解析、存储管理、右键菜单、Badge
 */

try { importScripts('lib/llm-providers.js', 'lib/prompts.js'); } catch (e) {}

const DEFAULTS = {
  provider: 'deepseek', endpoint: '', model: '', apiKey: '',
  resumeText: '', maxHistory: 10, // 免费版 10 条，付费版不限
};

chrome.runtime.onInstalled.addListener(async () => {
  chrome.contextMenus.create({ id: 'zhiwhale-analyze-selection', title: '🔍 发送到职鲸分析', contexts: ['selection'] });
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
  const { config } = await chrome.storage.local.get('config');
  if (!config) await chrome.storage.local.set({ config: DEFAULTS, analysisHistory: [], greetingHistory: [] });
});

chrome.action.onClicked.addListener((tab) => {
  chrome.sidePanel.open({ tabId: tab.id }).catch(() => chrome.tabs.create({ url: chrome.runtime.getURL('sidepanel/sidepanel.html') }));
});

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (info.menuItemId === 'zhiwhale-analyze-selection' && info.selectionText) {
    await chrome.storage.local.set({ _pendingSelection: { text: info.selectionText, ts: Date.now() } });
    chrome.sidePanel.open({ tabId: tab.id }).catch(() => chrome.tabs.create({ url: chrome.runtime.getURL('sidepanel/sidepanel.html') }));
  }
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  (async () => {
    switch (message.type) {
      case 'AI_CALL': { const text = await callAI(message.payload); sendResponse({ ok: true, text }); break; }
      case 'PARSE_JSON': { sendResponse({ ok: true, data: parseAIJson(message.text) }); break; }
      case 'TEST_CONNECTION': { const r = await testConnection(message.config); sendResponse(r); break; }
      case 'REQUEST_API_PERMISSION': { const g = await chrome.permissions.request({ origins: [message.origin] }); sendResponse({ ok: g }); break; }
      case 'CONFIG_GET': { const { config } = await chrome.storage.local.get('config'); sendResponse({ ok: true, config: config || DEFAULTS }); break; }
      case 'CONFIG_SAVE': { await chrome.storage.local.set({ config: { ...DEFAULTS, ...message.config } }); sendResponse({ ok: true }); break; }
      case 'HISTORY_GET': { const { analysisHistory = [] } = await chrome.storage.local.get('analysisHistory'); sendResponse({ ok: true, history: analysisHistory }); break; }
      case 'HISTORY_SAVE': { const { analysisHistory = [], config } = await chrome.storage.local.get(['analysisHistory', 'config']); const entry = { id: Date.now().toString(36), ...message.entry, savedAt: new Date().toISOString() }; const { zhiwhale_license } = await chrome.storage.local.get('zhiwhale_license'); const isPremium = zhiwhale_license?.valid; const maxItems = isPremium ? 9999 : 10; const updated = [entry, ...analysisHistory].slice(0, maxItems); await chrome.storage.local.set({ analysisHistory: updated }); sendResponse({ ok: true, entry, limited: !isPremium && analysisHistory.length >= 10 }); break; }
      case 'HISTORY_DELETE': { const { analysisHistory = [] } = await chrome.storage.local.get('analysisHistory'); await chrome.storage.local.set({ analysisHistory: analysisHistory.filter(e => e.id !== message.id) }); sendResponse({ ok: true }); break; }
      case 'HISTORY_CLEAR': { await chrome.storage.local.set({ analysisHistory: [] }); sendResponse({ ok: true }); break; }
      case 'GREETING_HISTORY_SAVE': { const { greetingHistory = [] } = await chrome.storage.local.get('greetingHistory'); const entry = { id: Date.now().toString(36), ...message.entry, savedAt: new Date().toISOString() }; await chrome.storage.local.set({ greetingHistory: [entry, ...greetingHistory].slice(0, 100) }); sendResponse({ ok: true, entry }); break; }
      case 'DOWNLOAD_REPORT': { await downloadFile(message.filename, message.content, message.mimeType || 'text/markdown'); sendResponse({ ok: true }); break; }
      case 'PAGE_INFO': {
        if (message.pageType === 'detail') { chrome.action.setBadgeText({ text: '🐋', tabId: _sender.tab?.id }); chrome.action.setBadgeBackgroundColor({ color: '#0ea5e9' }); }
        else if (message.pageType === 'list') { chrome.action.setBadgeText({ text: '📋', tabId: _sender.tab?.id }); chrome.action.setBadgeBackgroundColor({ color: '#3b82f6' }); }
        else { chrome.action.setBadgeText({ text: '', tabId: _sender.tab?.id }); }
        break;
      }
      case 'GET_PENDING_SELECTION': {
        const { _pendingSelection } = await chrome.storage.local.get('_pendingSelection');
        if (_pendingSelection) await chrome.storage.local.remove('_pendingSelection');
        sendResponse({ ok: true, selection: _pendingSelection || null }); break;
      }
      default: sendResponse({ ok: false, error: `未知消息类型：${message.type}` });
    }
  })().catch(error => sendResponse({ ok: false, error: error.message || String(error) }));
  return true;
});

async function callAI(payload) {
  const { config, messages, maxTokens = 1800, jsonMode = false, timeout = 30000 } = payload;
  if (!config?.apiKey) throw new Error('请先在设置中填写 API Key。');
  if (!messages?.length) throw new Error('消息内容为空。');
  const endpoint = buildEndpoint(config.provider || 'custom', config.endpoint);
  if (!endpoint) throw new Error('API 地址为空，请在设置中选择 AI 厂商。');
  const origin = new URL(endpoint).origin + '/*';
  const granted = await chrome.permissions.contains({ origins: [origin] });
  if (!granted) throw new Error(`PERMISSION_NEEDED:${origin}`);
  const headers = buildHeaders(config.provider, config.apiKey);
  const body = buildBody(config.provider, config.model, messages, maxTokens, jsonMode);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  let response;
  try { response = await fetch(endpoint, { method: 'POST', headers, body: JSON.stringify(body), signal: controller.signal }); }
  catch (e) { clearTimeout(timer); if (e?.name === 'AbortError') throw new Error(`AI 服务连接超时（${timeout / 1000} 秒）`); throw new Error(`无法连接 AI 服务：${endpoint}`); }
  finally { clearTimeout(timer); }
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const errDetail = data?.error?.message || data?.error?.code || `HTTP ${response.status}`;
    throw new Error(`AI 服务返回错误(${response.status})：${errDetail}`);
  }
  const content = (data?.choices?.[0]?.message?.content);
  if (!content && data?.choices?.[0]?.message?.content === '') throw new Error('AI 服务返回了空内容。');
  if (!content) {
    // 尝试非 OpenAI 格式（某些代理返回不同结构）
    const altContent = data?.content || data?.text || data?.result || (Array.isArray(data?.data) ? data.data[0]?.text : null);
    if (altContent) return typeof altContent === 'string' ? altContent : JSON.stringify(altContent);
    throw new Error('AI 服务返回格式异常，未找到有效内容。请检查模型名称或 API 地址。');
  }
  return Array.isArray(content) ? content.map(p => p?.text || '').join('') : content;
}

async function testConnection(config) { try { await callAI({ config, messages: [{ role: 'user', content: '只回复：连接成功' }], maxTokens: 20, timeout: 15000 }); return { ok: true }; } catch (e) { return { ok: false, error: e.message }; } }

function parseAIJson(text) {
  const raw = String(text || '').replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
  try { return JSON.parse(raw); } catch (_) {}
  for (const m of [...raw.matchAll(/```(?:json)?\s*([\s\S]*?)```/gi)]) { try { return JSON.parse(m[1].trim()); } catch (_) {} }
  for (const startChar of ['{', '[']) {
    const start = raw.indexOf(startChar);
    if (start >= 0) { let depth = 0, quoted = false, escaped = false; const endChar = startChar === '{' ? '}' : ']';
      for (let i = start; i < raw.length; i++) { const ch = raw[i]; if (quoted) { if (escaped) escaped = false; else if (ch === '\\') escaped = true; else if (ch === '"') quoted = false; continue; } if (ch === '"') { quoted = true; continue; } if (ch === startChar) depth++; if (ch === endChar && --depth === 0) { try { return JSON.parse(raw.slice(start, i + 1)); } catch (_) { break; } } } }
  }
  const preview = raw.replace(/\s+/g, ' ').slice(0, 200);
  const err = new Error(`AI 返回的内容不是可读取的 JSON。返回片段：${preview}`);
  err.rawResponse = raw.slice(0, 20000); throw err;
}

function buildEndpoint(providerKey, customEndpoint) {
  const m = { deepseek: 'https://api.deepseek.com/v1/chat/completions', openai: 'https://api.openai.com/v1/chat/completions', claude: 'https://api.anthropic.com/v1/chat/completions', qwen: 'https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions', zhipu: 'https://open.bigmodel.cn/api/paas/v4/chat/completions', moonshot: 'https://api.moonshot.cn/v1/chat/completions' };
  if (providerKey !== 'custom' && m[providerKey]) return m[providerKey];
  const base = (customEndpoint || '').trim().replace(/\/$/, ''); return base.endsWith('/chat/completions') ? base : `${base}/chat/completions`;
}
function buildHeaders(providerKey, apiKey) {
  if (providerKey === 'claude') return { 'Content-Type': 'application/json', 'x-api-key': apiKey || '' };
  return { 'Content-Type': 'application/json', 'Authorization': `Bearer ${apiKey || ''}` };
}
function buildBody(providerKey, model, messages, maxTokens, jsonMode) {
  const defaults = { deepseek: 'deepseek-chat', openai: 'gpt-4.1-mini', claude: 'claude-sonnet-5', qwen: 'qwen-plus', zhipu: 'glm-4-flash', moonshot: 'moonshot-v1-32k' };
  const body = { model: model || defaults[providerKey] || '', messages, temperature: 0.35, max_tokens: maxTokens };
  if (jsonMode && (providerKey === 'deepseek' || providerKey === 'zhipu')) body.response_format = { type: 'json_object' };
  return body;
}

async function downloadFile(filename, content, mimeType) {
  const blob = new Blob(['﻿' + content], { type: `${mimeType};charset=utf-8` });
  const reader = new FileReader();
  const dataUrl = await new Promise(r => { reader.onload = () => r(reader.result); reader.readAsDataURL(blob); });
  await chrome.downloads.download({ url: dataUrl, filename, saveAs: true });
}
