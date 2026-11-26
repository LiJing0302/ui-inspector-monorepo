(() => {
  'use strict';
  const CHANNEL = 'data-processing-toolbar:v1';
  const TOOL = 'dianping-customers';
  const LIST = '/nibmp/mva/gateway-proxy/consumer/h5/newgetconsumerlist';
  const PHONE = '/nibmp/mva/gateway-proxy/consumer/h5/batchgetoriginphone';
  const XHR_URL = Symbol.for('data-processing-toolbar:xhr-url');
  const loadedAdapters = globalThis[Symbol.for('data-processing-toolbar:adapters')] ||= new Set();
  if (loadedAdapters.has(TOOL)) return;
  loadedAdapters.add(TOOL);
  const state = { records: new Map(), payload: null, filterStatus: null, nextPage: 1, total: null, label: '待开始', detail: '', paused: false, busy: false, complete: false, listComplete: false, worker: false };
  let capture = null;

  function publish() {
    window.postMessage({ channel: CHANNEL, direction: 'status', tool: TOOL, state: {
      label: state.label, detail: state.detail, count: state.records.size, total: state.total,
      complete: state.complete,
      busy: state.busy, canPause: state.busy && !state.paused,
      canResume: !state.busy && state.paused && !state.complete
    } }, location.origin);
  }
  function parse(value) { try { return JSON.parse(value); } catch (_) { return null; } }
  function parseList(value) {
    return JSON.parse(value, (key, item, context) => {
      if (key !== 'mtShopId' || typeof item !== 'number') return item;
      if (context?.source && /^\d+$/.test(context.source)) return context.source;
      if (!Number.isSafeInteger(item)) throw new Error('门店 ID 超出浏览器安全整数范围，请升级浏览器后重试');
      return String(item);
    });
  }
  function idOf(row) {
    if (!row || typeof row !== 'object') return null;
    const entry = Object.entries(row).find(([key, value]) => /^consumer_?id$/i.test(key) && value != null && value !== '');
    return entry ? String(entry[1]) : null;
  }
  function findTotal(value) {
    if (!value || typeof value !== 'object') return null;
    for (const [key, entry] of Object.entries(value)) {
      if (/^(total|totalcount|total_count)$/i.test(key) && entry !== null && entry !== '' && Number.isFinite(Number(entry))) return Number(entry);
    }
    for (const entry of Object.values(value)) { const found = findTotal(entry); if (found !== null) return found; }
    return null;
  }
  function parseRows(json) {
    const candidates = [], empty = [];
    function visit(value, key = '') {
      if (!value || typeof value !== 'object') return;
      if (Array.isArray(value)) {
        if (value.some(idOf)) candidates.push(value);
        else if (!value.length && /^(list|rows|records|items|consumerlist)$/i.test(key)) empty.push(value);
        return;
      }
      for (const [name, entry] of Object.entries(value)) visit(entry, name);
    }
    visit(json);
    if (candidates.length) return candidates.sort((a, b) => b.length - a.length)[0];
    return empty.length ? [] : null;
  }
  function phoneMap(value) {
    if (!value || typeof value !== 'object') return null;
    if (value.consumerId2phoneMap && typeof value.consumerId2phoneMap === 'object' && !Array.isArray(value.consumerId2phoneMap)) return value.consumerId2phoneMap;
    for (const child of Object.values(value)) { const result = phoneMap(child); if (result) return result; }
    return null;
  }
  function request(path, payload) {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('POST', path, true);
      xhr.timeout = 30000;
      xhr.setRequestHeader('Content-Type', 'application/json');
      xhr.onload = () => {
        if (xhr.status < 200 || xhr.status >= 300) return reject(new Error(`HTTP ${xhr.status}`));
        let json;
        try { json = path === LIST ? parseList(xhr.responseText) : parse(xhr.responseText); }
        catch (error) { return reject(new Error(error instanceof SyntaxError ? '接口返回的不是有效 JSON' : error.message)); }
        if (!json || typeof json !== 'object') return reject(new Error('接口返回的不是有效 JSON'));
        resolve(json);
      };
      xhr.onerror = () => reject(new Error('网络请求失败'));
      xhr.ontimeout = () => reject(new Error('请求超时'));
      xhr.send(JSON.stringify(payload));
    });
  }
  function hookXhr() {
    const proto = XMLHttpRequest.prototype;
    if (!proto.open.__dataToolbar) {
      const open = proto.open;
      function wrappedOpen(method, url) { this[XHR_URL] = String(url); return open.apply(this, arguments); }
      wrappedOpen.__dataToolbar = true;
      proto.open = wrappedOpen;
    }
    if (!proto.send.__dataToolbar) {
      const send = proto.send;
      function wrappedSend(body) {
        if (capture && this[XHR_URL]?.includes(LIST) && typeof body === 'string') {
          const payload = parse(body);
          if (payload && typeof payload === 'object' && !Array.isArray(payload)) { const done = capture; capture = null; done(payload); }
        }
        return send.apply(this, arguments);
      }
      wrappedSend.__dataToolbar = true;
      proto.send = wrappedSend;
    }
  }
  hookXhr();
  setInterval(hookXhr, 1000);
  function findQuery() {
    return [...document.querySelectorAll('button, a, [role="button"], [class*="btn"], [class*="button"]')].find(element => {
      const rect = element.getBoundingClientRect(), style = getComputedStyle(element);
      return (element.innerText || element.textContent || '').trim() === '查询' && rect.width && rect.height && style.display !== 'none' && style.visibility !== 'hidden' && !element.disabled && element.getAttribute('aria-disabled') !== 'true';
    });
  }
  function captureClick(element) {
    hookXhr();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { capture = null; reject(new Error('未捕获到列表查询，请检查登录状态和页面')); }, 20000);
      capture = payload => { clearTimeout(timer); resolve(payload); };
      try { element.click(); } catch (error) { capture = null; clearTimeout(timer); reject(error); }
    });
  }
  function statusTabs() {
    return [...document.querySelectorAll('.mtdu-tabs-item')].map(element => ({
      element,
      title: element.querySelector('.cust-tab-label__title')?.textContent.trim(),
      active: element.classList.contains('mtdu-tab-active')
    })).filter(tab => tab.title);
  }
  async function captureFilter() {
    const button = findQuery();
    if (!button) throw new Error('未找到可用的“查询”按钮，请打开客资列表');
    if (!state.filterStatus) {
      const selected = statusTabs().find(tab => tab.active);
      if (!selected) throw new Error('未识别到当前客资状态标签，请检查页面后重试');
      state.filterStatus = selected.title;
    }
    const queryPayload = await captureClick(button);
    if (state.filterStatus === '全部') return queryPayload;
    await new Promise(resolve => requestAnimationFrame(resolve));
    const target = statusTabs().find(tab => tab.title === state.filterStatus);
    if (!target) throw new Error(`未找到状态标签“${state.filterStatus}”，请检查页面后重试`);
    if (target.active) throw new Error(`无法确认状态标签“${state.filterStatus}”的查询条件，请重新选择后重试`);
    return captureClick(target.element);
  }
  function pagePayload(payload, page) {
    const key = ['pageNo', 'pageNum', 'page'].find(name => name in payload) || 'pageNo';
    return { ...payload, [key]: page };
  }
  function loadTemplate() {
    return new Promise((resolve, reject) => {
      const requestId = `${Date.now()}-${Math.random()}`;
      const timer = setTimeout(() => { window.removeEventListener('message', receive); reject(new Error('读取导出模板超时，请重新加载插件')); }, 15000);
      function receive(event) {
        const message = event.data;
        if (event.source !== window || event.origin !== location.origin || message?.channel !== CHANNEL || message.direction !== 'template-response' || message.tool !== TOOL || message.requestId !== requestId) return;
        clearTimeout(timer); window.removeEventListener('message', receive);
        if (message.error) reject(new Error(message.error));
        else if (!(message.template instanceof ArrayBuffer)) reject(new Error('导出模板无效'));
        else resolve(message.template);
      }
      window.addEventListener('message', receive);
      window.postMessage({ channel: CHANNEL, direction: 'template-request', tool: TOOL, requestId }, location.origin);
    });
  }
  async function download() {
    const rows = [...state.records.values()];
    const entries = rows.map(row => ({ phone: String(row.完整手机号 ?? '').trim(), mtShopId: String(row.mtShopId ?? '') })).filter(entry => /^1\d{10}$/.test(entry.phone));
    const template = await loadTemplate();
    const content = await globalThis.DATA_PROCESSING_XLSX.createWorkbook(template, entries);
    const url = URL.createObjectURL(content);
    const a = document.createElement('a'); a.href = url; a.download = `商机导入_${new Date().toISOString().slice(0, 10)}.xlsx`; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
    return { exported: entries.length, skipped: rows.length - entries.length };
  }
  async function run() {
    if (state.worker) return;
    state.worker = true; state.busy = true; state.paused = false; state.label = '正在导出'; state.detail = state.payload ? '继续处理列表' : '正在获取当前筛选条件'; publish();
    try {
      if (!state.payload) state.payload = await captureFilter();
      while (!state.paused && !state.listComplete) {
        const page = state.nextPage;
        if (page > 10000) throw new Error('页数超过上限，请检查筛选范围');
        state.detail = `正在处理第 ${page} 页`; publish();
        const json = await request(LIST, pagePayload(state.payload, page));
        const rows = parseRows(json), total = findTotal(json);
        if (rows === null) throw new Error('无法识别列表响应，请检查登录状态或接口是否变化');
        if (total !== null) state.total = total;
        if (!rows.length) {
          if (total !== null && (page - 1) * Number(state.payload.pageSize || state.payload.size || 10) < total) throw new Error('列表提前返回空页，请稍后重试');
          state.listComplete = true; break;
        }
        const ids = rows.map(idOf);
        if (ids.some(id => !id)) throw new Error('列表包含无法识别的客户编号');
        const phones = phoneMap(await request(PHONE, { consumerids: ids.join(',') }));
        if (!phones) throw new Error('无法识别号码接口响应，请检查账号权限或接口是否变化');
        for (const [index, row] of rows.entries()) {
          const id = ids[index];
          state.records.set(id, { ...state.records.get(id), ...row, consumerId: id, 完整手机号: phones[id] || '', 导出页码: page });
        }
        state.nextPage = page + 1;
        const size = Number(state.payload.pageSize || state.payload.size || 10);
        if (total !== null ? page * size >= total : rows.length < size) { state.listComplete = true; break; }
      }
      if (state.listComplete && !state.paused) {
        state.detail = '正在生成 Excel 文件'; publish();
        const result = await download();
        state.complete = true;
        state.label = '导出完成'; state.detail = `已导出 ${result.exported} 条${result.skipped ? `，跳过 ${result.skipped} 条未返回完整手机号的记录` : ''}`;
      } else { state.label = '已暂停'; state.detail = '已完成当前请求，可继续导出'; }
    } catch (error) {
      state.paused = true; state.label = '已暂停'; state.detail = `${error.message}；处理后可继续重试`;
    } finally { state.worker = false; state.busy = false; publish(); }
  }
  window.addEventListener('message', event => {
    if (event.source !== window || event.origin !== location.origin) return;
    const msg = event.data;
    if (msg?.channel !== CHANNEL || msg.direction !== 'command' || msg.tool !== TOOL) return;
    if (msg.action === 'status') publish();
    if (msg.action === 'start' && !state.busy) {
      state.records.clear(); state.payload = null; state.filterStatus = null; state.nextPage = 1; state.total = null; state.complete = false; state.listComplete = false; run();
    }
    if (msg.action === 'pause' && state.busy) { state.paused = true; state.label = '正在暂停'; state.detail = '等待当前请求完成'; publish(); }
    if (msg.action === 'resume' && !state.busy && state.paused && !state.complete) run();
    if (msg.action === 'download') download().catch(error => { state.detail = error.message; publish(); });
  });
})();
