/**
 * 职鲸 v5 Popup — 快速入口：Boss 检测、OCR、工具、快捷设置
 */
const $ = id => document.getElementById(id);
const send = msg => new Promise((resolve, reject) => { chrome.runtime.sendMessage(msg, r => { const e = chrome.runtime.lastError; if (e) reject(new Error(e.message)); else if (r?.ok === false) reject(new Error(r.error || '未知错误')); else resolve(r); }); });
let config = {};
function escapeHtml(s) { return String(s ?? '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;'); }
function buildPopupEndpoint() {
  const presets = { deepseek:'https://api.deepseek.com/v1/chat/completions', openai:'https://api.openai.com/v1/chat/completions', claude:'https://api.anthropic.com/v1/chat/completions', qwen:'https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions', zhipu:'https://open.bigmodel.cn/api/paas/v4/chat/completions', moonshot:'https://api.moonshot.cn/v1/chat/completions' };
  const pk = config.provider || 'deepseek';
  if (pk !== 'custom' && presets[pk]) return presets[pk];
  const base = (config.endpoint || '').trim().replace(/\/$/,'');
  return base ? (base.endsWith('/chat/completions') ? base : base + '/chat/completions') : '';
}

document.addEventListener('DOMContentLoaded', async () => {
  try { const r = await send({ type: 'CONFIG_GET' }); config = r.config || {}; $('provider').value = config.provider || 'deepseek'; $('endpoint').value = config.endpoint || ''; $('apiKey').value = config.apiKey || ''; if (!config.endpoint) fillDefaults(); } catch (_) { fillDefaults(); }
  await detectPage(); bindEvents();
});

function fillDefaults() {
  const p = { deepseek:['https://api.deepseek.com/v1','deepseek-chat'], openai:['https://api.openai.com/v1','gpt-4.1-mini'], claude:['https://api.anthropic.com/v1','claude-sonnet-5'], qwen:['https://dashscope.aliyuncs.com/compatible-mode/v1','qwen-plus'], zhipu:['https://open.bigmodel.cn/api/paas/v4','glm-4-flash'], moonshot:['https://api.moonshot.cn/v1','moonshot-v1-32k'], custom:['',''] }[$('provider').value] || ['',''];
  if (p[0]) $('endpoint').value = p[0];
}

async function detectPage() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const isBoss = tab?.url && (tab.url.includes('zhipin.com') || tab.url.includes('bosszhipin.com'));
  if (!isBoss) { showBanner('non-boss','💡','非 Boss 直聘页面','打开 Boss 职位详情页自动识别，或手动输入 JD'); $('btnBoss').style.display = 'none'; return; }
  try {
    const data = await chrome.tabs.sendMessage(tab.id, { type: 'EXTRACT_BOSS_DATA' });
    if (data?.jobTitle) { showBanner('','📋',data.jobTitle,`${data.company||''} · ${data.salary||''} · ${data.city||data.location||''}`); $('banner').classList.remove('non-boss'); $('btnBoss').style.display='block'; try { sessionStorage.setItem('zhiwhale_boss_data',JSON.stringify(data)); } catch(_){} }
    else { showBanner('non-boss','📋','Boss 页面','请进入职位详情页'); $('btnBoss').style.display='none'; }
  } catch (_) { showBanner('non-boss','📋','Boss 页面','刷新后重试'); $('btnBoss').style.display='none'; }
}
function showBanner(cls, icon, title, sub) { const b = $('banner'); b.className = 'boss-banner '+(cls||''); b.querySelector('.icon').textContent = icon; $('bannerTitle').textContent = title; $('bannerSub').textContent = sub; }
function openSidePanel(tab) { chrome.sidePanel.open({ tabId: tab.id }).catch(() => chrome.tabs.create({ url: chrome.runtime.getURL('sidepanel/sidepanel.html') })); }

function bindEvents() {
  $('provider').addEventListener('change', fillDefaults);
  $('btnSave').addEventListener('click', async () => {
    config = { ...config, provider: $('provider').value, endpoint: $('endpoint').value.trim(), apiKey: $('apiKey').value.trim() };
    await send({ type: 'CONFIG_SAVE', config }); $('btnSave').textContent = '已保存 ✓'; setTimeout(() => { $('btnSave').textContent = '保存'; }, 2000);
  });
  $('btnBoss').addEventListener('click', async () => {
    const raw = sessionStorage.getItem('zhiwhale_boss_data'); if (!raw) { alert('未检测到 Boss 数据'); return; }
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    await chrome.storage.local.set({ pendingTask: { type: 'boss_full', data: JSON.parse(raw), ts: Date.now() } });
    openSidePanel(tab); window.close();
  });
  $('btnOCR').addEventListener('click', runOCR);
  document.querySelectorAll('#manualActions .btn').forEach(btn => btn.addEventListener('click', async () => {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    let text = ''; try { const r = await chrome.tabs.sendMessage(tab.id, { type: 'GET_SELECTED_TEXT' }); text = r?.text || ''; } catch (_) {}
    await chrome.storage.local.set({ pendingTask: { type: 'tool_with_text', mode: btn.dataset.mode, text, ts: Date.now() } });
    openSidePanel(tab); window.close();
  }));
  $('btnSidePanel').addEventListener('click', async () => { const [tab] = await chrome.tabs.query({ active: true, currentWindow: true }); openSidePanel(tab); window.close(); });
}

async function runOCR() {
  const body = $('body'); const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  body.innerHTML = `<div style="text-align:center;padding:30px 16px;"><div style="font-size:48px;">📸</div><div id="ocrStatus" style="font-size:14px;font-weight:600;">正在截取页面...</div><div style="width:100%;height:4px;background:var(--border);border-radius:2px;overflow:hidden;margin:12px 0;"><div id="ocrBar" style="width:10%;height:100%;background:var(--accent);transition:width .3s;"></div></div><div id="ocrDetail" style="font-size:12px;color:var(--sub);"></div></div>`;
  const setStatus = (m,p,d) => { const s=$('ocrStatus'); if(s)s.textContent=m; const b=$('ocrBar'); if(b)b.style.width=p+'%'; const t=$('ocrDetail'); if(t&&d)t.textContent=d; };
  try {
    setStatus('📷 截取页面...', 15);
    const screenshotUrl = await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'png' });
    if (!config.apiKey) { try { const r = await send({ type: 'CONFIG_GET' }); config = r.config || {}; } catch (_) {} }
    if (!config.apiKey) throw new Error('请先在设置中填入 API Key');
    // 检查是否支持视觉模型
    if (['deepseek','moonshot'].includes(config.provider || 'deepseek')) throw new Error('DeepSeek/Moonshot 不支持图片识别。请到侧边栏「设置」切换到 GPT-4o、Claude、通义千问或智谱。');
    // Popup 有用户手势上下文，在这里请求权限
    const ep = buildPopupEndpoint();
    if (ep) { const o = new URL(ep).origin + '/*'; if (!(await chrome.permissions.contains({origins:[o]}))) await chrome.permissions.request({origins:[o]}); }
    setStatus('🔍 AI 识别中...', 40, '使用视觉模型读取截图中的 JD 文字');
    const content = [{ type: 'text', text: '请读取这张网页截图中的所有可见文字。重点提取职位描述（JD）、岗位职责、任职要求等完整内容。不要概括或评价，只输出原文。输出格式：先输出"岗位名称：XXX"和"公司：XXX"，然后输出完整 JD 原文。' }, { type: 'image_url', image_url: { url: screenshotUrl } }];
    const jdText = await send({ type: 'AI_CALL', payload: { config, messages: [{ role: 'user', content }], maxTokens: 4000, timeout: 45000 } }).then(r => r.text);
    if (!jdText || jdText.length < 20) throw new Error('AI 未能提取足够文字。请手动选择 JD 后右键发送。');
    setStatus('✅ 识别完成', 100); $('ocrBar').style.width = '100%';
    try { sessionStorage.setItem('zhiwhale_ocr_jd', jdText); } catch (_) {}
    body.innerHTML = `<div style="text-align:center;padding:20px 16px;"><div style="font-size:36px;">✅</div><div style="font-size:15px;font-weight:600;margin:8px 0;">OCR 识别完成</div><div style="background:var(--card);border:1px solid var(--border);border-radius:6px;padding:10px;margin:12px 0;max-height:160px;overflow-y:auto;font-size:12px;text-align:left;white-space:pre-wrap;color:var(--sub);">${escapeHtml(jdText.slice(0,600))}${jdText.length>600?'...':''}</div><button id="btnFull" class="btn primary">🚀 一键全套分析</button><button id="btnJd" class="btn">📊 仅 JD 分析</button><button id="btnGreet" class="btn">💬 生成招呼语</button><button id="btnCopy" class="btn">📋 复制文字</button></div>`;
    $('btnFull').addEventListener('click', () => openSideWithOCR(jdText,'full',tab));
    $('btnJd').addEventListener('click', () => openSideWithOCR(jdText,'jd',tab));
    $('btnGreet').addEventListener('click', () => openSideWithOCR(jdText,'greeting',tab));
    $('btnCopy').addEventListener('click', () => { navigator.clipboard.writeText(jdText).then(() => { $('btnCopy').textContent = '✅ 已复制！'; }); });
  } catch (e) {
    body.innerHTML = `<div style="text-align:center;padding:30px 16px;"><div style="font-size:36px;">❌</div><div style="font-size:14px;margin:8px 0;">操作失败</div><div style="font-size:12px;color:var(--red);">${escapeHtml(e.message)}</div><div style="font-size:11px;color:var(--sub);margin:4px 0;">Tips: 纯文本模型不支持截图识别，请使用 GPT-4o/Claude 等视觉模型。</div><button id="btnRetry" class="btn primary">返回</button></div>`;
    $('btnRetry').addEventListener('click', () => window.close());
  }
}
async function openSideWithOCR(jdText, mode, tab) {
  await chrome.storage.local.set({ pendingTask: { type: 'ocr', jdText, mode, extra: { city:'', role:'OCR截图识别' }, ts: Date.now() } });
  openSidePanel(tab); window.close();
}
