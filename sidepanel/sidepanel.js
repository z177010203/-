/**
 * 职鲸 v5 Side Panel — 分析编排 + 招呼语 + 流式渲染
 */
let config = {}; let currentJob = null;
let collectedJobs = [];       // 批量招呼语收集篮
let selectedJobIndices = new Set(); // 选中的岗位索引
const $ = id => document.getElementById(id);
const send = msg => new Promise((resolve, reject) => {
  chrome.runtime.sendMessage(msg, resp => { const e = chrome.runtime.lastError; if (e) reject(new Error(e.message)); else if (resp?.ok === false) reject(new Error(resp.error || '未知错误')); else resolve(resp); });
});
let toastTimer;
function toast(msg) { const el = $('toast'); el.textContent = msg; el.classList.add('show'); clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove('show'), 4000); }
function escapeHtml(s) { return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
function formatTime(iso) { if (!iso) return ''; const d = new Date(iso); return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')} ${String(d.getHours()).padStart(2,'0')}:${String(d.getMinutes()).padStart(2,'0')}`; }

// 初始化 PDF.js worker
if (typeof pdfjsLib !== 'undefined') {
  pdfjsLib.GlobalWorkerOptions.workerSrc = chrome.runtime.getURL('lib/pdf.worker.min.js');
}

document.addEventListener('DOMContentLoaded', async () => {
  $('version').textContent = `v${chrome.runtime.getManifest().version}`;
  // 重试加载配置（Service Worker 可能还在启动中）
  for (let retry = 0; retry < 3; retry++) {
    try { const r = await send({ type: 'CONFIG_GET' }); if (r?.config && r.config.apiKey) { config = r.config; break; } config = r?.config || {}; break; }
    catch (_) { if (retry < 2) await new Promise(r => setTimeout(r, 300)); }
  }
  applyConfig();
  const { greetingRequirements } = await chrome.storage.local.get('greetingRequirements');
  $('greetingRequirements').value = greetingRequirements || '';
  bindAll(); checkPendingSelection(); checkPendingTask(); loadHistory();
  // 监听列表页自动提取
  chrome.runtime.onMessage.addListener((msg) => {
    if (msg.type === 'AUTO_EXTRACTED_JOB' && msg.data) {
      currentJob = msg.data;
      renderJobCard(msg.data);
      renderGreetingJobCard(msg.data);
      // 自动加入批量收集篮（去重）
      const job = msg.data;
      const isDup = collectedJobs.some(j => j.jobTitle === job.jobTitle && j.company === job.company);
      if (!isDup && job.jobTitle && job.jobTitle !== '未识别岗位名称') {
        collectedJobs.push(job);
        if (collectedJobs.length > 20) collectedJobs.shift(); // 最多 20 个
        renderCollectedJobs();
        toast(`已收集 ${collectedJobs.length} 个：${job.jobTitle}`);
      }
    }
  });
  // 加载激活状态 + 检查更新
  updateLicenseUI();
  updateGreetingReqsUI();
  updateLicenseFooter();
  checkUpdate();
});

function bindAll() {
  document.querySelectorAll('.tab').forEach(btn => btn.addEventListener('click', () => {
    document.querySelectorAll('.tab, .page').forEach(e => e.classList.remove('active'));
    btn.classList.add('active'); $(btn.dataset.tab).classList.add('active');
  }));
  $('provider').addEventListener('change', () => {
    const p = { deepseek:['https://api.deepseek.com/v1','deepseek-chat'], openai:['https://api.openai.com/v1','gpt-4.1-mini'], claude:['https://api.anthropic.com/v1','claude-sonnet-5'], qwen:['https://dashscope.aliyuncs.com/compatible-mode/v1','qwen-plus'], zhipu:['https://open.bigmodel.cn/api/paas/v4','glm-4-flash'], moonshot:['https://api.moonshot.cn/v1','moonshot-v1-32k'], custom:['',''] }[$('provider').value] || ['',''];
    $('endpoint').value = p[0]; $('model').value = p[1];
  });
  $('btnSaveConfig').addEventListener('click', async () => { config = { ...config, provider: $('provider').value, endpoint: $('endpoint').value.trim(), model: $('model').value.trim(), apiKey: $('apiKey').value.trim() }; await send({ type: 'CONFIG_SAVE', config }); toast('设置已保存'); });
  $('btnTestConnection').addEventListener('click', async () => {
    const btn = $('btnTestConnection'); btn.disabled = true; btn.textContent = '正在连接…';
    try {
      // 先同步 config + 请求权限（用户手势上下文）
      config = { ...config, provider: $('provider').value, endpoint: $('endpoint').value.trim(), model: $('model').value.trim(), apiKey: $('apiKey').value.trim() };
      await send({ type: 'CONFIG_SAVE', config });
      await ensureApiPermission();
      const r = await send({ type: 'TEST_CONNECTION', config });
      $('connectionStatus').innerHTML = r.ok ? '<span style="color:var(--green);">✅ 连接成功！</span>' : `<span style="color:var(--red);">❌ ${escapeHtml(r.error)}</span>`;
    }
    catch (e) { $('connectionStatus').innerHTML = `<span style="color:var(--red);">❌ ${escapeHtml(e.message)}</span>`; }
    finally { btn.disabled = false; btn.textContent = '🔌 测试连接'; }
  });
  $('btnSaveResume').addEventListener('click', async () => { config.resumeText = $('resumeText').value.trim(); await send({ type: 'CONFIG_SAVE', config }); toast('简历已保存'); });
  $('resumeFileInput').addEventListener('change', () => {
    const files = $('resumeFileInput').files;
    if (!files.length) return;
    extractResumeFiles(files);
  });
  $('btnClearHistory').addEventListener('click', async () => { await send({ type: 'HISTORY_CLEAR' }); loadHistory(); toast('历史已清空'); });
  $('btnExportGreetings').addEventListener('click', exportGreetingHistory);
  $('btnExportReports').addEventListener('click', exportLatestReport);
  $('btnCondensedExport').addEventListener('click', exportCondensedReport);
  $('btnOptimizeExport').addEventListener('click', exportOptimizedResume);
  $('btnExtractJob').addEventListener('click', extractCurrentJob);
  $('btnFullAnalysis').addEventListener('click', runFullAnalysis);
  document.querySelectorAll('.tool-card').forEach(c => c.addEventListener('click', () => runToolAnalysis(c.dataset.mode)));
  $('btnGenerateGreeting').addEventListener('click', generateGreeting);
  $('btnSaveGreetingReqs').addEventListener('click', async () => { await chrome.storage.local.set({ greetingRequirements: $('greetingRequirements').value.trim() }); toast('要求已保存'); });
  $('btnResetGreetingReqs').addEventListener('click', () => { $('greetingRequirements').value = '突出与岗位最相关的 1-2 个项目经历，用具体数据和成果证明能力。语气真诚、不卑不亢。'; toast('已恢复默认'); });
  $('btnSubmitFeedback').addEventListener('click', submitFeedback);
  $('btnActivate').addEventListener('click', activateLicense);
  $('btnLogoutLicense')?.addEventListener('click', deactivateLicense);
  $('btnCheckUpdate').addEventListener('click', () => checkUpdate(true));
  $('btnBatchGreeting').addEventListener('click', batchGenerateGreetings);
  $('btnClearCollection').addEventListener('click', () => { collectedJobs = []; selectedJobIndices.clear(); renderCollectedJobs(); toast('已清空'); });
  $('btnSelectAll').addEventListener('click', () => {
    if (selectedJobIndices.size === collectedJobs.length) { selectedJobIndices.clear(); }
    else { collectedJobs.forEach((_, i) => selectedJobIndices.add(i)); }
    renderCollectedJobs();
  });
  // 简历模板切换高亮
  document.querySelectorAll('input[name="resumeTemplate"]').forEach(r => r.addEventListener('change', async () => {
    if (r.value !== 'classic') {
      const tier = await LICENSE.getTier();
      if (tier === 'free') { r.checked = false; document.querySelector('input[value="classic"]').checked = true; toast('💎 切换模板是高级版功能。请在「关于」页升级。'); return; }
    }
    document.querySelectorAll('#templateSelector label').forEach(l => {
      l.style.border = '1px solid var(--line)'; l.style.background = '';
    });
    r.parentElement.style.border = '2px solid var(--green)';
    r.parentElement.style.background = 'var(--green-bg)';
  }));
}

function applyConfig() {
  $('provider').value = config.provider || 'deepseek'; $('endpoint').value = config.endpoint || ''; $('model').value = config.model || ''; $('apiKey').value = config.apiKey || ''; $('resumeText').value = config.resumeText || '';
  if (!config.endpoint && !config.model) $('provider').dispatchEvent(new Event('change'));
}

async function refreshConfig() { const r = await send({ type: 'CONFIG_GET' }); config = r.config || {}; }

// 确保 API 权限（必须在用户手势上下文中调用）
async function ensureApiPermission() {
  await refreshConfig();
  if (!config.apiKey || !config.endpoint) return;
  const pk = config.provider || 'deepseek';
  const m = { deepseek:'https://api.deepseek.com/v1/chat/completions', openai:'https://api.openai.com/v1/chat/completions', claude:'https://api.anthropic.com/v1/chat/completions', qwen:'https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions', zhipu:'https://open.bigmodel.cn/api/paas/v4/chat/completions', moonshot:'https://api.moonshot.cn/v1/chat/completions' };
  const ep = pk !== 'custom' && m[pk] ? m[pk] : (config.endpoint || '').trim().replace(/\/$/,'');
  if (!ep) return;
  const origin = new URL(ep).origin + '/*';
  if (!(await chrome.permissions.contains({ origins: [origin] }))) await chrome.permissions.request({ origins: [origin] });
}

async function aiCall(messages, maxTokens = 1800, jsonMode = false) {
  await ensureApiPermission();
  if (!config.apiKey) throw new Error('请先在「设置」中配置 API Key。');
  const r = await send({ type: 'AI_CALL', payload: { config, messages, maxTokens, jsonMode, timeout: 60000 } });
  return r.text;
}
async function aiJson(messages, maxTokens = 1800) { const text = await aiCall(messages, maxTokens, true); const r = await send({ type: 'PARSE_JSON', text }); return r.data; }

async function getActiveBossTab() {
  const [f] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (f && /zhipin\.com/.test(f.url || '')) return f;
  const c = await chrome.tabs.query({ url: ['*://*.zhipin.com/*', '*://*.bosszhipin.com/*'] });
  return c.sort((a, b) => (b.lastAccessed || 0) - (a.lastAccessed || 0))[0] || f;
}

async function extractCurrentJob() {
  const btn = $('btnExtractJob'); btn.disabled = true; btn.textContent = '正在读取…';
  try {
    const tab = await getActiveBossTab(); if (!tab) throw new Error('未找到 BOSS 直聘页面。');
    const data = await chrome.tabs.sendMessage(tab.id, { type: 'EXTRACT_BOSS_DATA' });
    if (!data || !data.jobTitle) throw new Error(data?._scoreText || '未能提取岗位信息');
    currentJob = data; renderJobCard(data); renderGreetingJobCard(data);
    toast(`已读取：${data.jobTitle} @ ${data.company || '未知公司'}`);
  } catch (e) { toast(e.message); }
  finally { btn.disabled = false; btn.textContent = '📋 读取当前岗位'; }
}

function renderJobCard(job) {
  $('jobCard').classList.remove('hidden'); $('jobBadge').textContent = job.source === 'manual' ? '手动输入' : (job.pageType || 'BOSS页面');
  $('jobTitle').textContent = job.jobTitle || '未识别'; $('jobMeta').textContent = [job.company, job.city || job.location, job.salary, job.experience].filter(Boolean).join(' · ');
  $('jobFullJD').textContent = job.jdText || '未提取到 JD 内容';
}
function renderGreetingJobCard(job) { $('greetingJobTitle').textContent = job.jobTitle || '未读取'; $('greetingJobMeta').textContent = [job.company, job.city || job.location, job.salary].filter(Boolean).join(' · '); }

async function getJDText() {
  if (currentJob?.jdText && currentJob.jdText.length > 40) return currentJob.jdText;
  if (currentJob) { try { const tab = await getActiveBossTab(); if (tab) { const data = await chrome.tabs.sendMessage(tab.id, { type: 'EXTRACT_BOSS_DATA' }); if (data?.jdText) { currentJob = data; return data.jdText; } } } catch (_) {} }
  const m = $('manualJD').value.trim(); if (m) { currentJob = currentJob || {}; currentJob.jdText = m; currentJob.jobTitle = currentJob.jobTitle || '手动输入'; currentJob.company = $('manualCompany').value || currentJob.company || ''; currentJob.source = 'manual'; return m; }
  return '';
}

function switchToTab(name) {
  document.querySelectorAll('.tab, .page').forEach(e => e.classList.remove('active'));
  const t = document.querySelector(`.tab[data-tab="${name}"]`); if (t) t.classList.add('active');
  const p = document.getElementById(name); if (p) p.classList.add('active');
}

async function runFullAnalysis() {
  const jdText = await getJDText(); if (!jdText) { toast('请先读取岗位或手动粘贴 JD'); return; }
  if (!config.resumeText) { toast('请先在「设置」中填写简历'); return; }
  const area = $('analysisResult'); const progress = $('analysisProgress'); const status = $('analysisStatus');
  area.innerHTML = ''; area.classList.remove('hidden'); progress.classList.remove('hidden'); status.classList.remove('hidden');
  const steps = [
    { key: 'jd', label: 'JD 解析', fn: () => PROMPTS.jd_parser(jdText, currentJob?.company || '', currentJob?.city || currentJob?.location || '', config.resumeText) },
    { key: 'match', label: '简历匹配', fn: () => PROMPTS.resume_matcher(jdText, config.resumeText) },
    { key: 'optimize', label: '简历优化', fn: () => PROMPTS.resume_optimizer(jdText, config.resumeText, '') },
    { key: 'interview', label: '面试准备', fn: () => PROMPTS.interview_trainer_2026(jdText, config.resumeText, '') },
  ];
  renderProgress(progress, steps.map(s => s.label));
  for (let i = 0; i < steps.length; i++) {
    setProgressActive(progress, i); updateStatus(status, `正在执行：${steps[i].label}…`, true);
    try {
      const text = await aiCall([{ role: 'user', content: steps[i].fn() }], 3000, false);
      markProgressDone(progress, i); const s = document.createElement('div'); s.innerHTML = markdownToHTML(text); area.appendChild(s); area.appendChild(document.createElement('hr'));
    } catch (e) { markProgressDone(progress, i, true); area.innerHTML += `<div style="padding:12px;background:var(--red-bg);border:1px solid #fecaca;border-radius:8px;"><strong>❌ ${steps[i].label} 失败</strong><p>${escapeHtml(e.message)}</p></div>`; }
    area.scrollTop = area.scrollHeight;
  }
  setProgressDone(progress); updateStatus(status, '✅ 全套分析完成！', false);
  $('btnCondensedExport').classList.remove('hidden');
  try { await send({ type: 'HISTORY_SAVE', entry: { mode: 'full_analysis', title: currentJob?.jobTitle || '', company: currentJob?.company || '', preview: (currentJob?.jobTitle || '') + ' — 全套分析', report: area.innerHTML.slice(0, 50000) } }); } catch (e) { console.error('历史保存失败', e); }
}

async function runToolAnalysis(mode) {
  const modeNames = { jd:'JD 深度分析', match:'简历匹配评分', optimize:'简历优化', interview:'面试模拟训练', salary:'薪资谈判顾问', recommend:'岗位智能推荐', company:'公司背景调查' };
  const jdText = await getJDText(); if (!jdText) { toast('请先读取岗位或手动粘贴 JD'); return; }
  const area = $('analysisResult'); const status = $('analysisStatus');
  area.innerHTML = ''; area.classList.remove('hidden'); $('analysisProgress').classList.add('hidden'); status.classList.remove('hidden');
  updateStatus(status, `正在执行：${modeNames[mode] || mode}…`, true);
  switchToTab('current');
  try {
    const extra = { company: currentJob?.company || $('manualCompany').value, city: currentJob?.city || currentJob?.location || $('manualCity').value, jobTitle: currentJob?.jobTitle || '', salary: currentJob?.salary || '' };
    let prompt;
    switch (mode) {
      case 'jd': prompt = PROMPTS.jd_parser(jdText, extra.company, extra.city, config.resumeText); break;
      case 'match': prompt = PROMPTS.resume_matcher(jdText, config.resumeText || '未提供简历'); break;
      case 'optimize': prompt = PROMPTS.resume_optimizer(jdText, config.resumeText || '未提供简历', ''); break;
      case 'interview': prompt = PROMPTS.interview_trainer_2026(jdText, config.resumeText || '未提供简历', ''); break;
      case 'salary': prompt = PROMPTS.salary_advisor(extra.city, currentJob?.jobTitle || '', currentJob?.experience || '', jdText); break;
      case 'recommend': prompt = PROMPTS.job_recommender(config.resumeText || '', extra.city); break;
      case 'company': {
        const isPro = await LICENSE.getTier().then(t => t === 'pro');
        prompt = isPro
          ? PROMPTS.advanced_background(extra.company || '', extra.city, currentJob?.jobTitle || '', jdText)
          : PROMPTS.company_background(extra.company || '', extra.city, currentJob?.jobTitle || '', jdText);
        if (!isPro) toast('💡 升级到👑专业版解锁竞品对比和决策矩阵');
        break;
      }
      default: throw new Error('未知分析模式');
    }
    const text = await aiCall([{ role: 'user', content: prompt }], 3000, false);
    area.innerHTML = markdownToHTML(text); updateStatus(status, `✅ ${modeNames[mode]} 完成！`, false);
    $('btnCondensedExport').classList.remove('hidden');
    try { await send({ type: 'HISTORY_SAVE', entry: { mode, title: currentJob?.jobTitle || extra.jobTitle || '', company: extra.company || '', preview: (currentJob?.jobTitle || '分析') + ` — ${modeNames[mode]}`, report: area.innerHTML.slice(0, 50000) } }); } catch (e) { console.error('历史保存失败', e); }
  } catch (e) { updateStatus(status, `❌ ${escapeHtml(e.message)}`, false); area.innerHTML = `<div style="padding:12px;background:var(--red-bg);border:1px solid #fecaca;border-radius:8px;"><strong>分析失败</strong><p>${escapeHtml(e.message)}</p></div>`; }
}

async function generateGreeting() {
  const jdText = await getJDText(); if (!jdText) { toast('请先读取岗位或手动粘贴 JD'); return; }
  if (!config.resumeText) { toast('请先在「设置」中填写简历'); return; }
  const btn = $('btnGenerateGreeting'); btn.disabled = true; btn.textContent = '正在生成…';
  try {
    const job = { title: currentJob?.jobTitle || '', company: currentJob?.company || '', location: currentJob?.city || currentJob?.location || '', salary: currentJob?.salary || '', description: jdText };
    const isQuantified = document.getElementById('quantifiedMode')?.checked;
    const promptContent = isQuantified
      ? PROMPTS.quantified_greeting(config.resumeText, job)
      : PROMPTS.greeting($('greetingRequirements').value.trim() || '无特殊要求', config.resumeText, job);
    const data = await aiJson([{ role: 'user', content: promptContent }], 1600);
    const greetings = data?.greetings || []; if (!greetings.length) throw new Error('AI 没有返回招呼语。');
    $('greetingCards').innerHTML = greetings.map((g, i) => `<div class="greeting-card"><div class="style-label">${escapeHtml(g.style || `风格${i+1}`)}</div><div class="text" id="gText${i}">${escapeHtml(g.text||'')}</div><div class="actions"><button class="copy-btn" data-text="${escapeHtml(g.text||'')}" onclick="copyGreeting(this)">📋 复制</button><button onclick="editGreeting(${i})">✏️ 编辑</button></div></div>`).join('');
    $('greetingResults').classList.remove('hidden'); $('greetingResults').scrollIntoView({ behavior:'smooth' });
    await send({ type: 'GREETING_HISTORY_SAVE', entry: { jobTitle: job.title, company: job.company, greetings: greetings.map(g => ({ style: g.style, text: g.text })) } }).catch(() => {});
    toast(`已生成 ${greetings.length} 条招呼语`);
  } catch (e) { toast(`生成失败：${e.message}`); }
  finally { btn.disabled = false; btn.textContent = '🚀 生成招呼语'; }
}

window.copyGreeting = function(btn) { navigator.clipboard.writeText(btn.dataset.text).then(() => { btn.textContent = '✅ 已复制'; setTimeout(() => { btn.textContent = '📋 复制'; }, 2000); }).catch(() => {}); };

// 编辑招呼语（存储原文到 data 属性，避免 onclick 注入问题）
window._greetingOriginals = {};
window.editGreeting = function(i) {
  const el = document.getElementById(`gText${i}`);
  const cur = el.textContent;
  window._greetingOriginals[i] = cur;
  el.innerHTML = `<textarea class="edit-area" id="ea${i}">${escapeHtml(cur)}</textarea>
    <div style="margin-top:6px;">
      <button id="saveEdit${i}" style="padding:4px 10px;border:1px solid var(--green);border-radius:5px;background:var(--green-bg);color:var(--green-dark);cursor:pointer;font-size:12px;">保存</button>
      <button id="cancelEdit${i}" style="padding:4px 10px;border:1px solid var(--line);border-radius:5px;cursor:pointer;font-size:12px;margin-left:6px;">取消</button>
    </div>`;
  document.getElementById(`saveEdit${i}`).addEventListener('click', () => window.saveGreetingEdit(i));
  document.getElementById(`cancelEdit${i}`).addEventListener('click', () => window.cancelGreetingEdit(i));
};
window.saveGreetingEdit = function(i) {
  const v = document.getElementById(`ea${i}`).value;
  const el = document.getElementById(`gText${i}`);
  el.textContent = v;
  el.closest('.greeting-card').querySelector('.copy-btn').dataset.text = v;
  delete window._greetingOriginals[i];
  toast('已修改');
};
window.cancelGreetingEdit = function(i) {
  const original = window._greetingOriginals[i] || '';
  document.getElementById(`gText${i}`).textContent = original;
  delete window._greetingOriginals[i];
};

function renderProgress(c, labels) { c.innerHTML = labels.map(l => `<span class="progress-step" data-step="${l}">${l}</span>`).join(''); }
function setProgressActive(c, i) { c.querySelectorAll('.progress-step').forEach((s, j) => { s.classList.toggle('done', j < i); s.classList.toggle('active', j === i); }); }
function markProgressDone(c, i, err) { const s = c.querySelectorAll('.progress-step')[i]; if (!s) return; s.classList.remove('active'); s.classList.add(err ? 'active' : 'done'); if (err) { s.style.color = 'var(--red)'; s.style.borderColor = 'var(--red)'; } }
function setProgressDone(c) { c.querySelectorAll('.progress-step').forEach(s => { s.classList.remove('active'); s.classList.add('done'); }); }
function updateStatus(el, msg, spinner) { el.textContent = ''; if (spinner) { const s = document.createElement('span'); s.className = 'spinner'; el.appendChild(s); } el.appendChild(document.createTextNode(msg)); }

async function loadHistory() {
  try {
    const { history } = await send({ type: 'HISTORY_GET' }); const list = history || [];
    if (!list.length) { $('historyList').innerHTML = '<p class="hint">暂无分析记录</p>'; return; }
    $('historyList').innerHTML = list.slice(0, 20).map(e => `<div class="history-item" data-id="${e.id}"><div><div class="mode">${escapeHtml(e.preview||e.title||e.mode)}</div><div class="time">${formatTime(e.savedAt)}</div></div><button class="text-btn" data-id="${e.id}" data-action="view">查看</button><button class="text-btn" data-id="${e.id}" data-action="delete" style="color:var(--red);">删除</button></div>`).join('');
    $('historyList').querySelectorAll('[data-action="view"]').forEach(b => b.addEventListener('click', () => { const e = list.find(x => x.id === b.dataset.id); if (e?.report) { switchToTab('current'); $('analysisResult').innerHTML = e.report; $('analysisResult').classList.remove('hidden'); $('analysisProgress').classList.add('hidden'); $('analysisStatus').classList.remove('hidden'); $('analysisStatus').textContent = `📁 历史 · ${formatTime(e.savedAt)}`; $('analysisResult').scrollIntoView({ behavior:'smooth' }); } else toast('该记录无完整报告'); }));
    $('historyList').querySelectorAll('[data-action="delete"]').forEach(b => b.addEventListener('click', async () => { await send({ type: 'HISTORY_DELETE', id: b.dataset.id }); loadHistory(); toast('已删除'); }));
  } catch (_) { $('historyList').innerHTML = '<p class="hint">无法加载历史</p>'; }
}

async function exportCondensedReport() {
  const jdText = await getJDText();
  if (!jdText || !config.resumeText) { toast('请先完成分析'); return; }
  // 收集已有的分析作为参考
  const existingReport = document.querySelector('#analysisResult')?.innerHTML || '';
  const btn = $('btnCondensedExport'); btn.disabled = true; btn.textContent = '正在生成精炼报告…';
  try {
    const extra = { company: currentJob?.company || '', city: currentJob?.city || currentJob?.location || '', jobTitle: currentJob?.jobTitle || '', salary: currentJob?.salary || '' };
    const prompt = PROMPTS.condensed_report(jdText, config.resumeText, extra, existingReport);
    const text = await aiCall([{ role: 'user', content: prompt }], 4000, false);
    const filename = `职鲸精炼报告_${currentJob?.jobTitle || '分析'}_${new Date().toISOString().slice(0, 10)}.doc`;
    await send({ type: 'DOWNLOAD_REPORT', filename, content: text, mimeType: 'application/msword' });
    toast('精炼报告已导出');
  } catch (e) { toast(`导出失败：${e.message}`); }
  finally { btn.disabled = false; btn.textContent = '📋 导出精炼报告（1-2页）'; }
}

async function exportOptimizedResume() {
  if (!config.resumeText) { toast('请先在「我的简历」中保存简历'); return; }
  const jdText = await getJDText();
  const btn = $('btnOptimizeExport'); btn.disabled = true; btn.textContent = '正在生成…';
  try {
    // 一步到位：原简历 + JD → 直接输出优化后的 HTML 简历
    const prompt = PROMPTS.resume_export(jdText || '', config.resumeText, '');
    const final = await aiCall([{ role: 'user', content: prompt }], 6000, false);
    // 确保输出是 HTML（有可能被包在代码块里）
    let html = final;
    const codeMatch = html.match(/```html?\s*([\s\S]*?)```/);
    if (codeMatch) html = codeMatch[1];
    if (!html.trim().startsWith('<!DOCTYPE') && !html.trim().startsWith('<html')) {
      const template = getSelectedTemplate();
      const css = RESUME_TEMPLATES[template] || RESUME_TEMPLATES.classic;
      html = `<!DOCTYPE html><html><head><meta charset="UTF-8"><style>${css} li{margin:2pt 0}</style></head><body>${html}</body></html>`;
    } else {
      // 替换 AI 输出的 CSS 为选择的模板
      const template = getSelectedTemplate();
      const css = RESUME_TEMPLATES[template] || RESUME_TEMPLATES.classic;
      html = html.replace(/<style>[\s\S]*?<\/style>/, `<style>${css}</style>`);
    }
    const filename = `职鲸优化简历_${new Date().toISOString().slice(0, 10)}.doc`;
    await send({ type: 'DOWNLOAD_REPORT', filename, content: html, mimeType: 'application/msword' });
    toast('优化简历已导出（.doc，可用 Word 打开）');
  } catch (e) { toast(`导出失败：${e.message}`); }
  finally { btn.disabled = false; btn.textContent = '📝 导出优化简历'; }
}

async function exportLatestReport() {
  const area = $('analysisResult'); if (!area || area.classList.contains('hidden') || !area.innerHTML.trim()) { toast('请先运行一次分析'); return; }
  const md = htmlToMarkdown(area.innerHTML);
  await send({ type: 'DOWNLOAD_REPORT', filename: `职鲸报告_${currentJob?.jobTitle||'分析'}_${new Date().toISOString().slice(0,10)}.md`, content: md }); toast('报告已导出');
}
async function exportGreetingHistory() {
  const { greetingHistory = [] } = await chrome.storage.local.get('greetingHistory');
  if (!greetingHistory.length) { toast('暂无招呼语记录'); return; }
  const csv = '﻿' + ['生成时间','岗位','公司','风格','招呼语内容'].map(v => `"${String(v).replace(/"/g,'""')}"`).join(',') + '\r\n' +
    greetingHistory.flatMap(e => (e.greetings||[]).map(g => [e.savedAt||'', e.jobTitle||'', e.company||'', g.style||'', g.text||''].map(v => `"${String(v??'').replace(/"/g,'""')}"`).join(','))).join('\r\n');
  await send({ type: 'DOWNLOAD_REPORT', filename: `职鲸招呼语_${new Date().toISOString().slice(0,10)}.csv`, content: csv, mimeType: 'text/csv' }); toast('已导出 CSV');
}

async function extractResumeFiles(files) {
  const status = $('resumeFileList');
  let all = '';
  for (const f of files) {
    status.textContent = `正在解析 ${f.name}…`;
    try {
      const ext = (f.name.split('.').pop() || '').toLowerCase();
      let text = '';

      if (ext === 'txt') {
        text = await new Promise((resolve, reject) => {
          const r = new FileReader(); r.onload = () => resolve(r.result || '');
          r.onerror = () => reject(new Error('读取失败')); r.readAsText(f);
        });
      } else if (ext === 'docx' || ext === 'doc') {
        // mammoth.js 解析 DOCX
        const buf = await new Promise((resolve, reject) => {
          const r = new FileReader(); r.onload = () => resolve(r.result);
          r.onerror = () => reject(new Error('读取失败')); r.readAsArrayBuffer(f);
        });
        const result = await mammoth.extractRawText({ arrayBuffer: buf });
        text = result.value || '';
        if (!text.trim()) throw new Error('文档为空');
        if (result.messages.length) console.log('Mammoth messages:', result.messages);
      } else if (ext === 'pdf') {
        status.textContent = `正在解析 ${f.name}（PDF 文本提取）…`;
        const buf = await new Promise((resolve, reject) => {
          const r = new FileReader(); r.onload = () => resolve(r.result);
          r.onerror = () => reject(new Error('读取失败')); r.readAsArrayBuffer(f);
        });
        const pdf = await pdfjsLib.getDocument({ data: buf }).promise;
        const pages = [];
        for (let i = 1; i <= pdf.numPages; i++) {
          const page = await pdf.getPage(i);
          const content = await page.getTextContent();
          const pageText = content.items.map(item => item.str).join(' ');
          if (pageText.trim()) pages.push(pageText.trim());
        }
        text = pages.join('\n');
        if (!text.trim()) throw new Error('PDF 中没有可提取的文字层（可能是扫描件）');
      } else {
        throw new Error(`格式不支持：${ext}`);
      }

      if (text.trim().length < 20) throw new Error('提取的文字太少');
      all += `\n--- ${f.name} ---\n${text.trim()}\n`;
    } catch (e) {
      status.textContent = `❌ ${f.name}：${e.message}`;
      return;
    }
  }

  // AI 清洗：去掉 PDF 元数据碎片，只保留简历内容
  status.textContent = '正在用 AI 清洗格式…';
  try {
    all = await cleanResumeText(all);
  } catch (_) { /* 清洗失败就用原始文本 */ }

  $('resumeText').value = all.trim();
  config.resumeText = all.trim();
  await send({ type: 'CONFIG_SAVE', config });
  status.textContent = `✅ 已提取并清洗，共 ${all.trim().length} 字。请检查后保存。`;
}

async function cleanResumeText(rawText) {
  if (!config.apiKey) return rawText; // 没配 API Key 就跳过清洗
  const prompt = `你是一个简历文本清洗工具。以下是 PDF/Word 文件解析出的原始文本，其中包含大量格式标记、乱码字符、元数据碎片。

## 任务
1. 删除所有乱码、格式标记、PDF 元数据碎片（如 %PDF、obj、endobj、stream、xref、/Type、/Page 等）
2. 删除明显不是简历内容的段落（如文件路径、版本号、随机字符序列）
3. 保留完整的简历内容：个人信息、联系方式、工作经历、项目经历、教育背景、技能等
4. 恢复正确的段落结构和换行
5. 对明显错位的内容进行合理排序（个人信息在前，经历按时间倒序）

## 输出要求
只输出清洗后的简历原文，不要添加任何说明、分析或评价。

## 原始文本
${rawText.slice(0, 12000)}

请输出清洗后的简历内容：`;

  const text = await aiCall([{ role: 'user', content: prompt }], 4000, false);
  return text || rawText;
}

// 版本比较：v1.2.3 → [1,2,3]
function parseVer(v) { return String(v).replace(/^v/, '').split('.').map(Number); }
function isNewer(a, b) { const pa = parseVer(a), pb = parseVer(b); for (let i = 0; i < 3; i++) { if ((pa[i] || 0) > (pb[i] || 0)) return true; if ((pa[i] || 0) < (pb[i] || 0)) return false; } return false; }

async function checkUpdate(showStatus = false) {
  const updateUrl = config.updateUrl || 'https://raw.githubusercontent.com/z177010203/-/main/version.json';
  const current = chrome.runtime.getManifest().version;
  // 显示当前版本
  const verEl = document.getElementById('currentVer');
  if (verEl) verEl.textContent = `v${current}`;
  const statusEl = document.getElementById('updateStatus');
  const btn = document.getElementById('btnCheckUpdate');

  try {
    if (btn) { btn.disabled = true; btn.textContent = '检查中…'; }
    if (statusEl && showStatus) statusEl.innerHTML = '<span style="color:var(--muted);">正在检查…</span>';

    const resp = await fetch(updateUrl, { cache: 'no-cache' });
    if (!resp.ok) {
      if (statusEl && showStatus) statusEl.innerHTML = '<span style="color:var(--red);">❌ 无法连接到更新服务器</span>';
      return;
    }
    const remote = await resp.json();
    if (remote.version && isNewer(remote.version, current)) {
      // 有新版本
      const el = document.getElementById('updateBadge');
      if (el) {
        el.innerHTML = `🆕 v${remote.version} 可用 · <a href="${remote.download || '#'}" target="_blank" style="color:#0ea5e9;">点击下载</a>`;
        el.style.display = '';
      }
      if (statusEl) statusEl.innerHTML = `<span style="color:#f59e0b;">🆕 发现新版本 v${remote.version}！<br>👉 <a href="${remote.download || '#'}" target="_blank" style="color:#0ea5e9;">点击此处下载最新版</a><br>下载后参照 README 更新步骤安装</span>`;
    } else {
      // 已是最新
      if (statusEl && showStatus) statusEl.innerHTML = '<span style="color:var(--green);">✅ 已是最新版本</span>';
    }
  } catch (_) {
    if (statusEl && showStatus) statusEl.innerHTML = '<span style="color:var(--red);">❌ 检查失败，请检查网络后重试</span>';
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = '🔍 检查更新'; }
  }
}

async function updateLicenseFooter() {
  const info = await LICENSE.getLicenseInfo();
  const footer = document.querySelector('footer');
  if (!footer) return;
  if (info.tier !== 'free') {
    const masked = info.email ? info.email.replace(/(.{2}).*(@.*)/, '$1***$2') : '';
    footer.innerHTML = `Made with ❤️ by 睡好好 · 2927806910@qq.com<br>${info.emoji} 已授权：${masked} · 请勿分享激活码<br>© 2026 职鲸 — 版权所有`;
  }
}

async function deactivateLicense() {
  await chrome.storage.local.remove('zhiwhale_license');
  updateLicenseUI();
  updateGreetingReqsUI();
  updateLicenseFooter();
  toast('已退出登录，可重新激活或升级档位');
}

async function updateGreetingReqsUI() {
  const tier = await LICENSE.getTier();
  const lock = document.getElementById('greetingReqsLock');
  const content = document.getElementById('greetingReqsContent');
  if (tier === 'free') {
    if (lock) lock.style.display = '';
    if (content) content.style.display = 'none';
  } else {
    if (lock) lock.style.display = 'none';
    if (content) content.style.display = '';
  }
}

async function updateLicenseUI() {
  try {
    const info = await LICENSE.getLicenseInfo();
    const badge = document.getElementById('premiumBadge');
    const area = document.getElementById('activationArea');
    const status = document.getElementById('activateStatus');
    const logoutBtn = document.getElementById('btnLogoutLicense');
    if (info.tier === 'free') {
      badge.textContent = '🆓 免费版（未激活）';
      badge.style.background = '#f0fdf4'; badge.style.color = '#16a34a';
      if (area) area.style.display = '';
      if (logoutBtn) logoutBtn.style.display = 'none';
    } else {
      badge.innerHTML = `${info.emoji} ${info.name} · ¥${info.price}买断 · ${info.email}`;
      badge.style.background = info.tier === 'pro' ? '#fefce8' : '#f0f9ff';
      badge.style.color = info.tier === 'pro' ? '#a16207' : '#0369a1';
      if (area) area.style.display = 'none';
      if (logoutBtn) logoutBtn.style.display = 'inline-block';
      if (status) status.innerHTML = '<span style="color:var(--green);">✅ 已激活，永久有效。换电脑？输入原邮箱+激活码重新激活即可。</span>';
    }
  } catch (_) {}
}

// (deactivateLicense 已在上面定义，此处移除重复)
async function _deprecated_deactivateLicense() {
}

async function activateLicense() {
  const email = document.getElementById('licenseEmail')?.value.trim();
  const key = document.getElementById('licenseKey')?.value.trim();
  const status = document.getElementById('activateStatus');
  if (!email) { status.innerHTML = '<span style="color:var(--red);">请输入购买时使用的邮箱</span>'; return; }
  if (!key) { status.innerHTML = '<span style="color:var(--red);">请输入激活码</span>'; return; }
  const btn = document.getElementById('btnActivate');
  btn.disabled = true; btn.textContent = '验证中…';
  try {
    const result = LICENSE.validateKey(key, email);
    if (result.valid) {
      await LICENSE.save(result);
      status.innerHTML = `<span style="color:var(--green);">✅ 激活成功！${result.emoji} ${result.name} · ¥${result.price} · 绑定 ${result.email} · 永久有效</span>`;
      updateLicenseUI();
    } else {
      status.innerHTML = `<span style="color:var(--red);">❌ ${result.reason}</span>`;
    }
  } catch (e) {
    status.innerHTML = `<span style="color:var(--red);">验证失败：${e.message}</span>`;
  } finally { btn.disabled = false; btn.textContent = '🔓 激活'; }
}

// ═══════════════════════════════════════
// 岗位收集篮
// ═══════════════════════════════════════
function renderCollectedJobs() {
  const count = document.getElementById('collectedCount');
  const list = document.getElementById('collectedJobs');
  const selCount = document.getElementById('selectedCount');
  if (count) count.textContent = `已收集 ${collectedJobs.length} 个岗位`;
  if (selCount) selCount.textContent = selectedJobIndices.size;
  if (!list) return;
  if (!collectedJobs.length) {
    selectedJobIndices.clear();
    list.innerHTML = '<p class="hint">去 BOSS 列表页点击岗位卡片，这里会自动出现…</p>';
    return;
  }
  // 新加入的岗位默认选中
  collectedJobs.forEach((_, i) => { if (!selectedJobIndices.has(i) && i === collectedJobs.length - 1) selectedJobIndices.add(i); });
  list.innerHTML = collectedJobs.map((j, i) => `
    <div class="history-item" style="padding:8px 10px;align-items:center;">
      <input type="checkbox" ${selectedJobIndices.has(i) ? 'checked' : ''} onchange="toggleJobSelect(${i}, this.checked)" style="flex:0 0 auto;width:16px;height:16px;cursor:pointer;">
      <div style="flex:1;min-width:0;margin-left:8px;">
        <div style="font-size:12px;font-weight:700;">${escapeHtml(j.jobTitle || '未识别')}</div>
        <div style="font-size:10px;color:var(--muted);">${escapeHtml([j.company, j.salary, j.city || j.location].filter(Boolean).join(' · '))}</div>
      </div>
      <button class="text-btn" onclick="removeCollectedJob(${i})" style="color:var(--red);flex:0 0 auto;">✕</button>
    </div>
  `).join('');
}
window.toggleJobSelect = function(i, checked) { if (checked) selectedJobIndices.add(i); else selectedJobIndices.delete(i); renderCollectedJobs(); };
window.removeCollectedJob = function(i) { collectedJobs.splice(i, 1); selectedJobIndices.delete(i); const updated = new Set(); [...selectedJobIndices].forEach(idx => { if (idx > i) updated.add(idx - 1); else updated.add(idx); }); selectedJobIndices = updated; renderCollectedJobs(); };

// ═══════════════════════════════════════
// 批量招呼语（👑专业版 · 从收集篮生成）
// ═══════════════════════════════════════
async function batchGenerateGreetings() {
  const tier = await LICENSE.getTier();
  if (tier !== 'pro') { toast('👑 批量招呼语是专业版功能。请在「关于」页升级。'); return; }
  if (!config.resumeText) { toast('请先在「我的简历」中保存简历'); return; }
  const selectedJobs = collectedJobs.filter((_, i) => selectedJobIndices.has(i));
  if (!selectedJobs.length) { toast('请先勾选要生成招呼语的岗位'); return; }

  const btn = document.getElementById('btnBatchGreeting');
  btn.disabled = true; btn.textContent = `正在生成 ${selectedJobs.length} 个岗位…`;
  const resultsDiv = document.getElementById('batchResults');
  resultsDiv.classList.remove('hidden');
  resultsDiv.innerHTML = '';

  for (let i = 0; i < selectedJobs.length; i++) {
    const job = selectedJobs[i];
    btn.textContent = `正在生成 ${i + 1}/${selectedJobs.length}…`;
    try {
      const jobData = { title: job.jobTitle || '', company: job.company || '', location: job.city || job.location || '', salary: job.salary || '', description: job.jdText || '' };
      const prompt = PROMPTS.greeting('无特殊要求', config.resumeText, jobData);
      const data = await aiJson([{ role: 'user', content: prompt }], 1600);
      const greetings = data?.greetings || [];
      const html = greetings.map((g, j) => `<div class="greeting-card"><div class="style-label">${escapeHtml(g.style || `风格${j+1}`)}</div><div class="text">${escapeHtml(g.text||'')}</div><div class="actions"><button class="copy-btn" data-text="${escapeHtml(g.text||'')}" onclick="copyGreeting(this)">📋 复制</button></div></div>`).join('');
      resultsDiv.innerHTML += `<h4 style="margin-top:12px;">📌 ${escapeHtml(job.jobTitle || `岗位${i+1}`)} · ${escapeHtml(job.company || '')}</h4>${html}`;
    } catch (e) {
      resultsDiv.innerHTML += `<p style="color:var(--red);margin-top:8px;">❌ ${escapeHtml(job.jobTitle || '未知岗位')}：${escapeHtml(e.message)}</p>`;
    }
  }
  btn.disabled = false; btn.textContent = '📨 批量生成招呼语';
  toast(`已生成 ${selectedJobs.length} 个岗位的招呼语`);
}

// ═══════════════════════════════════════
// 简历模板样式表
// ═══════════════════════════════════════
const RESUME_TEMPLATES = {
  classic: `body{width:210mm;margin:20mm auto;font-family:"微软雅黑","PingFang SC",sans-serif;font-size:10.5pt;line-height:1.6;color:#333}
h1{font-size:18pt;text-align:center;margin-bottom:4pt;letter-spacing:2pt}
.contact{text-align:center;font-size:9pt;color:#666;margin-bottom:12pt}
h2{font-size:11pt;border-bottom:2px solid #0ea5e9;padding-bottom:3pt;margin:16pt 0 8pt}`,

  modern: `body{width:210mm;margin:25mm auto;font-family:"PingFang SC","Helvetica Neue",sans-serif;font-size:10pt;line-height:1.8;color:#222;background:#fff}
h1{font-size:16pt;text-align:left;margin-bottom:2pt;font-weight:300;letter-spacing:3pt;border-bottom:1px solid #e0e0e0;padding-bottom:12pt}
.contact{text-align:left;font-size:8pt;color:#999;margin-bottom:20pt}
h2{font-size:9pt;text-transform:uppercase;letter-spacing:2pt;color:#888;margin:20pt 0 6pt;padding-bottom:3pt;border-bottom:1px solid #e8e8e8}`,

  compact: `body{width:210mm;margin:15mm auto;font-family:"微软雅黑","PingFang SC",sans-serif;font-size:9pt;line-height:1.4;color:#333}
h1{font-size:14pt;text-align:center;margin-bottom:2pt}
.contact{text-align:center;font-size:8pt;color:#666;margin-bottom:8pt}
h2{font-size:10pt;border-bottom:1.5px solid #333;padding-bottom:2pt;margin:10pt 0 5pt}`,
};

function getSelectedTemplate() {
  const sel = document.querySelector('input[name="resumeTemplate"]:checked');
  return sel?.value || 'classic';
}

async function submitFeedback() {
  const email = document.getElementById('feedbackEmail')?.value.trim() || '未填写';
  const features = document.getElementById('feedbackFeatures')?.value.trim() || '未填写';
  const result = document.getElementById('feedbackResult')?.value || '未选择';
  const story = document.getElementById('feedbackStory')?.value.trim() || '未填写';
  const suggestions = document.getElementById('feedbackSuggestions')?.value.trim() || '未填写';
  const version = chrome.runtime.getManifest().version;

  const resultLabels = { got_interview: '✅ 收到了面试邀约', got_offer: '🎉 拿到了 offer', not_yet: '⏳ 还没，正在努力', just_starting: '🚀 刚开始使用' };

  const subject = encodeURIComponent(`[职鲸反馈] ${resultLabels[result] || '用户反馈'} — v${version}`);
  const body = encodeURIComponent(
`===== 职鲸用户反馈 =====
版本：v${version}
时间：${new Date().toLocaleString('zh-CN')}

【联系方式】
${email}

【常用功能】
${features}

【求职成果】
${resultLabels[result] || result}

【成功故事】
${story}

【建议/问题】
${suggestions}

===== 系统信息 =====
UserAgent: ${navigator.userAgent}
===== 数据仅用于产品改进 =====`
  );

  // 打开用户默认邮箱客户端，内容预填
  const mailto = `mailto:2927806910@qq.com?subject=${subject}&body=${body}`;
  const statusEl = document.getElementById('feedbackStatus');
  try {
    window.open(mailto, '_blank');
    statusEl.innerHTML = '<span style="color:var(--green);">✅ 已打开邮件客户端，请点击发送即可。感谢你的反馈！</span>';
  } catch (_) {
    statusEl.innerHTML = '<span style="color:var(--red);">发送失败，请直接发邮件到 2927806910@qq.com</span>';
  }
}

async function checkPendingSelection() {
  try { const r = await send({ type: 'GET_PENDING_SELECTION' }); if (r?.selection?.text) { $('manualJD').value = r.selection.text; currentJob = { jdText: r.selection.text, jobTitle: '右键发送文本', company: '', source: 'manual' }; toast('已接收选中文字'); } } catch (_) {}
}
async function checkPendingTask() {
  try {
    const { pendingTask } = await chrome.storage.local.get('pendingTask'); if (!pendingTask) return; await chrome.storage.local.remove('pendingTask');
    await new Promise(r => setTimeout(r, 300));
    switch (pendingTask.type) {
      case 'ocr': $('manualJD').value = pendingTask.jdText||''; currentJob = { jdText: pendingTask.jdText||'', jobTitle: pendingTask.extra?.role||'OCR识别', company: '', source: 'manual' }; toast('已接收 OCR 识别的 JD');
        if (pendingTask.mode === 'greeting') { switchToTab('greeting'); } else { switchToTab('current'); await new Promise(r => setTimeout(r, 500)); if (pendingTask.mode === 'full') runFullAnalysis(); else runToolAnalysis(pendingTask.mode||'jd'); } break;
      case 'boss_full': currentJob = pendingTask.data; renderJobCard(currentJob); renderGreetingJobCard(currentJob); switchToTab('current'); toast(`已加载：${currentJob.jobTitle}`); await new Promise(r => setTimeout(r, 500)); runFullAnalysis(); break;
      case 'tool_with_text': if (pendingTask.text) { $('manualJD').value = pendingTask.text; currentJob = { jdText: pendingTask.text, jobTitle: '选中文字', company: '', source: 'manual' }; } switchToTab('current'); await new Promise(r => setTimeout(r, 500)); runToolAnalysis(pendingTask.mode||'jd'); break;
    }
  } catch (_) {}
}

function markdownToHTML(md) {
  if (!md) return '';
  let h = md.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/^#### (.+)$/gm,'<h4>$1</h4>').replace(/^### (.+)$/gm,'<h3>$1</h3>').replace(/^## (.+)$/gm,'<h2>$1</h2>').replace(/^# (.+)$/gm,'<h1>$1</h1>').replace(/\*\*(.+?)\*\*/g,'<strong>$1</strong>').replace(/\*(.+?)\*/g,'<em>$1</em>').replace(/`([^`]+)`/g,'<code>$1</code>').replace(/```(\w*)\n([\s\S]*?)```/g,'<pre><code>$2</code></pre>').replace(/^---$/gm,'<hr>').replace(/^> (.+)$/gm,'<blockquote>$1</blockquote>').replace(/^[*-] (.+)$/gm,'<li>$1</li>').replace(/^\d+\. (.+)$/gm,'<li>$1</li>').replace(/^\|(.+)\|$/gm, line => line.includes('---') ? '' : '<tr>'+line.split('|').filter(c => c.trim()).map(c => `<td>${c.trim()}</td>`).join('')+'</tr>').replace(/\n\n/g,'</p><p>').replace(/\n/g,'<br>');
  h = '<p>'+h+'</p>'; h = h.replace(/<p>(<li>[\s\S]*?<\/li>)<\/p>/g,'<ul>$1</ul>').replace(/<\/li><br><li>/g,'</li><li>').replace(/<p>\s*<\/p>/g,'').replace(/<p>(<(?:h[1-4]|ul|ol|pre|blockquote|hr|table))/g,'$1').replace(/(<\/(?:h[1-4]|ul|ol|pre|blockquote|table)>)\s*<\/p>/g,'$1');
  return h;
}
function htmlToMarkdown(html) {
  let md = html.replace(/<h1>(.*?)<\/h1>/gi,'# $1\n\n').replace(/<h2>(.*?)<\/h2>/gi,'## $1\n\n').replace(/<h3>(.*?)<\/h3>/gi,'### $1\n\n').replace(/<h4>(.*?)<\/h4>/gi,'#### $1\n\n').replace(/<strong>(.*?)<\/strong>/gi,'**$1**').replace(/<em>(.*?)<\/em>/gi,'*$1*').replace(/<code>(.*?)<\/code>/gi,'`$1`').replace(/<pre><code>(.*?)<\/code><\/pre>/gi,'```\n$1\n```\n').replace(/<blockquote>(.*?)<\/blockquote>/gi,'> $1\n').replace(/<li>(.*?)<\/li>/gi,'- $1\n').replace(/<hr>/gi,'---\n').replace(/<br>/gi,'\n').replace(/<[^>]+>/g,'').replace(/&amp;/g,'&').replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&quot;/g,'"');
  return md.replace(/\n{3,}/g,'\n\n').trim();
}




