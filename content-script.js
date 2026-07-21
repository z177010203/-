/**
 * 职鲸 Content Script — BOSS 页面数据提取 + 列表页自动捕获
 */
(function () {
  'use strict';
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();

  function init() {
    const pageType = window.BossExtractor.detectPageType();
    if (pageType === 'other') return;

    if (pageType === 'detail') {
      const data = window.BossExtractor.extract();
      try { sessionStorage.setItem('zhiwhale_boss_data', JSON.stringify(data)); } catch (_) {}
    }

    // 列表页：监听点击，自动捕获激活的岗位
    if (pageType === 'list') {
      document.addEventListener('click', (e) => {
        const card = e.target.closest('.job-card-wrap, [class*="job-card"], li[class*="item"]');
        if (!card) return;
        // 等右侧详情面板更新
        setTimeout(() => {
          const data = window.BossExtractor.extract();
          if (data.jobTitle && data.jobTitle !== '未识别岗位名称') {
            try { sessionStorage.setItem('zhiwhale_boss_data', JSON.stringify(data)); } catch (_) {}
            // 实时推送给侧边栏
            try { chrome.runtime.sendMessage({ type: 'AUTO_EXTRACTED_JOB', data }); } catch (_) {}
          }
        }, 800);
      }, true);
    }

    try { chrome.runtime.sendMessage({ type: 'PAGE_INFO', pageType, url: window.location.href }); } catch (_) {}
  }

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg.type === 'EXTRACT_BOSS_DATA') { sendResponse(window.BossExtractor.extract()); return true; }
    if (msg.type === 'GET_PAGE_TYPE') { sendResponse({ pageType: window.BossExtractor.detectPageType() }); return true; }
    if (msg.type === 'GET_SELECTED_TEXT') { sendResponse({ text: window.getSelection().toString().trim() }); return true; }
  });
})();
