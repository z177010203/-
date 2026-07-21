/**
 * Boss 直聘 DOM 多策略提取器
 * v2 — 修复列表页激活卡片定位问题
 */
const BossExtractor = {
  /**
   * 获取当前激活的职位作用域元素
   * - 列表页：返回 .job-detail-container（右侧详情面板）
   * - 详情页：返回整个 document
   * @returns {{ scope: Element, isList: boolean, activeCard: Element|null }}
   */
  _getScope() {
    const isList = window.location.pathname.includes('/web/geek/jobs');
    if (!isList) return { scope: null, isList: false, activeCard: null };

    // 列表页：优先使用右侧详情面板
    const detailContainer = document.querySelector('.job-detail-container');
    if (detailContainer) {
      // 同时找到左侧激活的卡片（用于提取公司名等不在详情面板中的信息）
      const activeCard = document.querySelector('.job-card-wrap.active, .job-card-wrap[class*="active"]');
      return { scope: detailContainer, isList: true, activeCard };
    }
    return { scope: null, isList: true, activeCard: null };
  },

  /**
   * 多策略选择器：在指定 scope 内查找，没找到就回退到全文档
   */
  _trySelectors(selectors, postProcess, scope) {
    const searchIn = (el) => {
      if (!el) return null;
      for (const sel of selectors) {
        try {
          const found = el.querySelector(sel) || (el.matches && el.matches(sel) ? el : null);
          if (found) {
            const text = (found.textContent || found.innerText || found.value || '').trim();
            if (text && text.length > 0) return postProcess ? postProcess(text, found) : text;
          }
        } catch (_) {}
      }
      return null;
    };
    // 先在 scope 内搜
    if (scope) {
      const result = searchIn(scope);
      if (result) return result;
    }
    // 回退到全文档
    return searchIn(document);
  },

  _regexFromScope(regex, scope, group = 0) {
    const text = scope?.innerText || document.body?.innerText || '';
    const m = text.match(regex);
    return m ? (m[group] || m[0]).trim() : '';
  },

  extract() {
    const { scope, isList, activeCard } = this._getScope();
    const result = {
      source: 'boss', url: window.location.href,
      jobTitle: '', company: '', salary: '', city: '',
      experience: '', education: '', jdText: '', tags: [],
      extractedAt: new Date().toISOString(), pageType: isList ? '职位列表' : '岗位详情'
    };
    const confidence = {};

    result.jobTitle = this._extractJobTitle(scope);          confidence.jobTitle = result.jobTitle ? 'high' : 'low';
    result.company = this._extractCompany(scope, activeCard); confidence.company = result.company ? 'high' : 'low';
    result.salary = this._extractSalary(scope);              confidence.salary = result.salary ? 'high' : 'low';
    result.city = this._extractCity(scope);                  confidence.city = result.city ? 'high' : 'low';
    result.experience = this._extractExperience(scope);      confidence.experience = result.experience ? 'medium' : 'low';
    result.education = this._extractEducation(scope);        confidence.education = result.education ? 'medium' : 'low';
    result.jdText = this._extractJDText(scope);              confidence.jdText = result.jdText ? 'high' : 'low';
    result.tags = this._extractTags(scope);                  confidence.tags = result.tags.length > 0 ? 'medium' : 'low';

    if (!result.jdText || result.jdText.length < 50) {
      result.jdText = this._fallbackFullPageText();
      confidence.jdText = result.jdText.length > 50 ? 'medium' : 'low';
    }

    const scores = { high: 3, medium: 2, low: 1 };
    const vals = Object.values(confidence);
    confidence.overall = Math.round(vals.reduce((s, v) => s + (scores[v] || 1), 0) / vals.length);
    result.confidence = { overall: confidence.overall, details: confidence };
    result._scoreText = confidence.overall >= 3 ? '✅ 高置信度' : confidence.overall >= 2 ? '⚠️ 中置信度，建议检查' : '❌ 低置信度，请手动选择 JD 文字后右键发送';
    return result;
  },

  _extractJobTitle(scope) {
    let t = this._trySelectors(['h1', '[class*="name"] h1', '[class*="title"] h1', '.job-name', '.name h1', '[class*="JobName"]', '[class*="job-title"]'], null, scope);
    if (t && t.length < 100) return t;
    t = this._regexFromScope(/^(.{2,40}(运营|经理|工程师|专员|实习生|设计师|产品|开发|测试|分析|助理|主管|总监))\s*$/m, scope, 1);
    if (t) return t;
    t = (document.title || '').replace(/[|｜\-—–].*$/, '').replace(/Boss直聘/i, '').trim();
    return t.length < 60 ? t : '';
  },

  _extractCompany(scope, activeCard) {
    // 列表页：优先从左侧激活卡片获取公司名
    if (activeCard) {
      const fromCard = this._trySelectors(['[class*="company"]', '[class*="boss-name"]', '.company-name', '.boss-info-attr'], null, activeCard);
      if (fromCard) return fromCard;
    }
    let c = this._trySelectors(['[class*="company"] a', '[class*="company-name"]', '[class*="CompanyName"]', '[class*="company-info"] a', '[class*="name"] [class*="company"]', '.boss-info-attr'], null, scope);
    if (!c) { const m = (document.title || '').match(/[|｜\-—–](.+?)招聘/); if (m) c = m[1].trim(); }
    if (!c) c = this._regexFromScope(/^(.{2,20}(科技|网络|软件|信息|数据|医疗|教育|文化|传媒|咨询|技术|集团|有限|公司))\s*$/m, scope, 1);
    return c;
  },

  _extractSalary(scope) {
    let s = this._trySelectors(['.salary', '[class*="salary"]', '[class*="Salary"]', '.red', 'span[class*="red"]', '[class*="ceiling"]'], null, scope);
    if (!s) s = this._regexFromScope(/(\d{1,3}K\s*[-~至到]\s*\d{1,3}K)/, scope, 1);
    if (!s) s = this._regexFromScope(/(\d+[-~]\d+[Kk千元]?[\/月]*)/, scope, 1);
    return s;
  },

  _extractCity(scope) {
    let c = this._trySelectors(['[class*="area"]', '[class*="location"]', '[class*="city"]', '[class*="district"]', '[class*="job-area"]'], null, scope);
    if (!c) c = this._regexFromScope(/(北京|上海|广州|深圳|杭州|成都|武汉|南京|西安|重庆|苏州|天津|长沙|郑州|合肥|厦门|福州|青岛|大连|沈阳|济南|长春|哈尔滨|昆明|贵阳|南宁|海口|拉萨|乌鲁木齐|兰州|银川|西宁|呼和浩特|石家庄|太原)/, scope, 1);
    return c;
  },

  _extractExperience(scope) {
    let e = this._trySelectors(['[class*="experience"]', '[class*="exp"]'], null, scope);
    if (!e) e = this._regexFromScope(/(\d+[-~至到]\d+年经验|经验不限|应届生?|在校.?应届)/, scope, 1);
    return e;
  },

  _extractEducation(scope) {
    let e = this._trySelectors(['[class*="education"]', '[class*="degree"]'], null, scope);
    if (!e) e = this._regexFromScope(/(本科及以上?|硕士及以上?|博士|大专及以上?|学历不限)/, scope, 1);
    return e;
  },

  _extractJDText(scope) {
    const containers = ['[class*="detail-content"]', '[class*="job-sec"]', '[class*="job-detail"]', '[class*="JobDesc"]', '[class*="description"]', '[class*="job-box"] [class*="inner"]', '.detail-content', '.job-detail', '.job-sec', '.desc'];
    for (const sel of containers) {
      try {
        const el = scope ? scope.querySelector(sel) : document.querySelector(sel);
        if (!el) continue;
        const text = el.textContent.trim();
        if (text.length > 80) return text;
      } catch (_) {}
    }
    // 回退：在 scope 内找含关键字的区块
    const searchRoot = scope || document;
    const allDivs = searchRoot.querySelectorAll('div, section, article');
    for (const div of allDivs) {
      const text = div.textContent || '';
      if ((text.includes('岗位职责') || text.includes('任职要求') || text.includes('职位描述')) && text.length > 80 && text.length < 10000) return text.trim();
    }
    return '';
  },

  _extractTags(scope) {
    const tags = new Set();
    const searchRoot = scope || document;
    try {
      searchRoot.querySelectorAll('[class*="tag"], [class*="skill"], [class*="label"], [class*="badge"]').forEach(el => {
        const t = el.textContent.trim();
        if (t && t.length < 20 && !/^\d+$/.test(t)) tags.add(t);
      });
    } catch (_) {}
    const jdText = this._extractJDText(scope) || (scope?.innerText || document.body?.innerText || '');
    ['Python', 'SQL', 'Excel', '数据分析', '用户研究', 'AIGC', '大模型', 'LLM',
     'Prompt', 'Agent', 'RAG', '产品运营', '用户增长', '内容运营', '社群运营',
     '项目管理', '跨部门沟通', '竞品分析', 'SaaS', 'B端', 'C端', 'AI',
     '人工智能', '机器学习', '深度学习', '自然语言处理', 'NLP', 'CV',
     'Figma', 'Axure', '墨刀', 'Jira', 'Notion', '飞书'].forEach(s => {
      if (jdText.toLowerCase().includes(s.toLowerCase())) tags.add(s);
    });
    return Array.from(tags).slice(0, 20);
  },

  _fallbackFullPageText() {
    const text = document.body?.innerText || ''; if (!text) return '';
    const anchors = ['职位描述', '岗位职责', '工作内容', '任职要求', '职位要求', '岗位要求']; let bestStart = 0;
    for (const a of anchors) { const idx = text.indexOf(a); if (idx > 0) { bestStart = idx; break; } }
    return text.slice(bestStart, bestStart + 5000).trim();
  },

  detectPageType() {
    const url = window.location.href;
    if (/\/job_detail\/|gongsi\/\d+\.html/.test(url)) return 'detail';
    if (/\/c\d+\/|search\?|query=/.test(url) || document.querySelectorAll('[class*="job-list"] li, [class*="job-card"]').length > 3) return 'list';
    if (/\/web\/geek\/jobs/.test(url)) return 'list';
    return 'other';
  },
};
window.BossExtractor = BossExtractor;
