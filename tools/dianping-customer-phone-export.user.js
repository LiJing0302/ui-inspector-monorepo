// ==UserScript==
// @name         [旧版] 大众点评客资中心 - 完整电话批量导出
// @namespace    local.dianping.customer-export
// @version      1.0.0
// @description  捕获当前筛选条件后逐页请求列表与批量电话接口，合并数据后导出 CSV。
// @match        https://e.dianping.com/vg-pc-platform-customer-center/*
// @match        https://e.dianping.com/app/merchant-platform/*
// @run-at       document-start
// @grant        none
// ==/UserScript==

(function () {
  'use strict';

  const LIST_API = '/nibmp/mva/gateway-proxy/consumer/h5/newgetconsumerlist';
  const PHONE_API = '/nibmp/mva/gateway-proxy/consumer/h5/batchgetoriginphone';
  const SCRIPT_ID = 'dp-customer-phone-export';
  const WAIT_LIST_MS = 20_000;

  const state = {
    running: false,
    paused: false,
    cancelRequested: false,
    listVersion: 0,
    latestList: null,
    baseListPayload: null,
    nextPageNo: null,
    records: new Map(),
    errors: [],
    startedAt: null,
  };

  function isTargetPage() {
    return location.pathname.includes('/vg-pc-platform-customer-center/');
  }

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  function asJson(value) {
    if (!value || typeof value !== 'string') return null;
    try {
      return JSON.parse(value);
    } catch (_) {
      return null;
    }
  }

  function findRows(value, found) {
    if (!value || typeof value !== 'object') return;
    if (Array.isArray(value)) {
      const firstObject = value.find((entry) => entry && typeof entry === 'object' && !Array.isArray(entry));
      if (firstObject && getConsumerId(firstObject)) found.push(value);
      for (const entry of value) findRows(entry, found);
      return;
    }
    for (const entry of Object.values(value)) findRows(entry, found);
  }

  function getConsumerId(row) {
    if (!row || typeof row !== 'object') return null;
    for (const [key, value] of Object.entries(row)) {
      if (/^consumer_?id$/i.test(key) && value !== undefined && value !== null) return String(value);
    }
    return null;
  }

  function findTotal(value) {
    if (!value || typeof value !== 'object') return null;
    for (const [key, entry] of Object.entries(value)) {
      if (/^(total|totalcount|total_count)$/i.test(key) && Number.isFinite(Number(entry))) return Number(entry);
    }
    for (const entry of Object.values(value)) {
      const total = findTotal(entry);
      if (total !== null) return total;
    }
    return null;
  }

  function readPageNumber(body) {
    const parsed = asJson(body);
    if (!parsed || typeof parsed !== 'object') return null;
    for (const key of ['pageNo', 'pageNum', 'page']) {
      if (Number.isFinite(Number(parsed[key]))) return Number(parsed[key]);
    }
    return null;
  }

  function parseListResponse(raw, requestBody) {
    const json = asJson(raw);
    if (!json) return null;
    const candidates = [];
    findRows(json, candidates);
    const rows = candidates.sort((a, b) => b.length - a.length)[0] || [];
    if (!rows.length) return null;
    return { pageNo: readPageNumber(requestBody), total: findTotal(json), rows };
  }

  function parsePhoneMap(raw) {
    const json = asJson(raw);
    const map = json && json.consumerId2phoneMap;
    return map && typeof map === 'object' ? map : null;
  }

  function handleResponse(url, raw, requestBody) {
    if (url.includes(LIST_API)) {
      const list = parseListResponse(raw, requestBody);
      if (!list) return;
      state.latestList = list;
      state.baseListPayload = asJson(requestBody) || state.baseListPayload;
      state.listVersion += 1;
      render();
      return;
    }

  }

  // Requests use page XHR; the page runtime may modify them before they are sent.
  function requestFromPage(path, payload) {
    const body = JSON.stringify(payload);
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('POST', path, true);
      xhr.setRequestHeader('Content-Type', 'application/json');
      xhr.onload = () => {
        if (xhr.status >= 200 && xhr.status < 300) {
          resolve({ raw: xhr.responseText, body });
        } else {
          reject(new Error(`HTTP ${xhr.status}`));
        }
      };
      xhr.onerror = () => reject(new Error('网络请求失败'));
      xhr.send(body);
    });
  }

  function setPageNumber(payload, pageNo) {
    const next = { ...payload };
    const key = ['pageNo', 'pageNum', 'page'].find((candidate) => candidate in next) || 'pageNo';
    next[key] = pageNo;
    return next;
  }

  function pageSize(payload) {
    return Number(payload.pageSize || payload.size || 10);
  }

  // Capture list responses from the page's XMLHttpRequest traffic.
  function patchXhr() {
    const prototype = XMLHttpRequest.prototype;
    if (prototype.open.__dpCustomerExportPatched && prototype.send.__dpCustomerExportPatched) return;

    const originalOpen = prototype.open;
    const originalSend = prototype.send;

    function patchedOpen(method, url) {
      this.__dpCustomerExportUrl = String(url);
      this.addEventListener('load', () => {
        const requestUrl = this.__dpCustomerExportUrl || '';
        if (!requestUrl.includes(LIST_API)) return;
        try {
          handleResponse(requestUrl, this.responseText, this.__dpCustomerExportBody);
        } catch (error) {
          console.warn('[DP 客资导出] 读取接口响应失败', error);
        }
      });
      return originalOpen.apply(this, arguments);
    }

    function patchedSend(body) {
      this.__dpCustomerExportBody = typeof body === 'string' ? body : '';
      return originalSend.apply(this, arguments);
    }

    patchedOpen.__dpCustomerExportPatched = true;
    patchedSend.__dpCustomerExportPatched = true;
    prototype.open = patchedOpen;
    prototype.send = patchedSend;
  }

  function textOf(element) {
    return (element.innerText || element.textContent || '').replace(/\s+/g, ' ').trim();
  }

  function isVisible(element) {
    const style = getComputedStyle(element);
    const rect = element.getBoundingClientRect();
    return style.display !== 'none' && style.visibility !== 'hidden' && rect.width > 0 && rect.height > 0;
  }

  function isDisabled(element) {
    let current = element;
    for (let depth = 0; current && depth < 4; depth += 1, current = current.parentElement) {
      if (
        current.disabled ||
        current.getAttribute('aria-disabled') === 'true' ||
        /(?:^|\s)(?:disabled|is-disabled)(?:\s|$)/.test(current.className || '')
      ) return true;
    }
    return false;
  }

  function findTextControl(text) {
    const candidates = Array.from(document.querySelectorAll('button, a, span, div, li, p'))
      .filter((element) => textOf(element) === text && isVisible(element));
    for (const element of candidates) {
      const control = element.closest('button, a, [role="button"], [class*="btn"], [class*="button"]') || element;
      if (!isDisabled(control)) return control;
    }
    return null;
  }

  function clickTextControl(text) {
    const control = findTextControl(text);
    if (!control) return false;
    control.click();
    return true;
  }

  async function waitForVersion(key, after, timeout) {
    const started = Date.now();
    while (Date.now() - started < timeout) {
      if (state.cancelRequested || state.paused) return null;
      if (state[key] > after) return true;
      await sleep(150);
    }
    return false;
  }

  function scalar(value) {
    if (value === null || value === undefined) return '';
    if (typeof value === 'object') return JSON.stringify(value);
    return String(value);
  }

  function mergePage(list, phones) {
    for (const row of list.rows) {
      const consumerId = getConsumerId(row);
      if (!consumerId) continue;
      const existing = state.records.get(consumerId) || {};
      state.records.set(consumerId, {
        ...existing,
        ...row,
        consumerId,
        完整手机号: phones[consumerId] || existing.完整手机号 || '',
        导出页码: list.pageNo || '',
      });
    }
  }

  function setError(message) {
    state.errors.push(message);
    state.paused = true;
    state.running = false;
    render();
  }

  async function exportCurrentFilter() {
    if (state.running) return;
    if (!isTargetPage()) {
      setError('请在“客资中心”列表所在的页面框架中启动脚本。');
      return;
    }

    state.running = true;
    state.paused = false;
    state.cancelRequested = false;
    state.records.clear();
    state.errors = [];
    state.baseListPayload = null;
    state.nextPageNo = null;
    state.startedAt = new Date();
    render();

    let listVersion = state.listVersion;
    if (!clickTextControl('查询')) {
      setError('未找到“查询”按钮。请先打开客资中心列表。');
      return;
    }

    const loaded = await waitForVersion('listVersion', listVersion, WAIT_LIST_MS);
    if (loaded !== true) {
      if (!state.paused && !state.cancelRequested) setError('等待当前筛选的列表响应超时。请确认页面仍处于登录状态。');
      return;
    }
    const payload = state.baseListPayload;
    if (!payload || !state.latestList) {
      setError('未能取得当前筛选条件。');
      return;
    }
    await exportByApi(state.latestList, payload);
  }

  function resume() {
    if (state.running) return;
    state.running = true;
    state.paused = false;
    state.cancelRequested = false;
    state.errors = [];
    render();
    if (state.baseListPayload && state.nextPageNo) {
      exportByApi(null, state.baseListPayload);
    } else {
      // Paused before the initial filter payload was received.
      state.running = false;
      exportCurrentFilter();
    }
  }

  async function exportByApi(firstList, payload) {
    let list = firstList;
    let pageNo = list ? (list.pageNo || 1) : state.nextPageNo;
    while (state.running && !state.paused && !state.cancelRequested) {
      try {
        if (!list) {
          const response = await requestFromPage(LIST_API, setPageNumber(payload, pageNo));
          list = parseListResponse(response.raw, response.body);
          if (!list) throw new Error('列表接口未返回可识别的客户记录');
        }
        state.nextPageNo = list.pageNo || pageNo;
        render();

        const consumerids = list.rows.map(getConsumerId).filter(Boolean).join(',');
        if (!consumerids) throw new Error('当前页没有可识别的 consumerid');
        const phoneResponse = await requestFromPage(PHONE_API, { consumerids });
        const phones = parsePhoneMap(phoneResponse.raw);
        if (!phones) throw new Error('批量电话接口未返回 consumerId2phoneMap');
        mergePage(list, phones);
        render();

        const isLastPage = list.rows.length < pageSize(payload)
          || (Number.isFinite(list.total) && (list.pageNo || pageNo) * pageSize(payload) >= list.total);
        if (isLastPage) {
          state.running = false;
          state.nextPageNo = null;
          render();
          downloadCsv();
          return;
        }
        pageNo = (list.pageNo || pageNo) + 1;
        state.nextPageNo = pageNo;
        list = null;
      } catch (error) {
        if (!state.paused && !state.cancelRequested) {
          setError(`接口请求失败：${error.message}。可稍后点击“继续”重试。`);
        }
        return;
      }
    }
  }

  function quoteCsv(value) {
    return `"${scalar(value).replace(/"/g, '""')}"`;
  }

  function downloadCsv() {
    const rows = Array.from(state.records.values());
    if (!rows.length) return;
    const preferred = ['consumerId', '完整手机号', '导出页码'];
    const keys = new Set();
    for (const row of rows) Object.keys(row).forEach((key) => keys.add(key));
    const columns = [...preferred.filter((key) => keys.delete(key)), ...Array.from(keys).sort()];
    const content = [columns.map(quoteCsv).join(',')]
      .concat(rows.map((row) => columns.map((column) => quoteCsv(row[column])).join(',')))
      .join('\r\n');
    const blob = new Blob(['\uFEFF', content], { type: 'text/csv;charset=utf-8' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = `客资中心_完整手机号_${new Date().toISOString().slice(0, 10)}.csv`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
  }

  function render() {
    const root = document.getElementById(SCRIPT_ID);
    if (!root) return;
    const total = state.latestList && state.latestList.total ? ` / ${state.latestList.total}` : '';
    const status = state.running ? '正在导出' : state.paused ? '已暂停' : state.records.size ? '已完成或已停止' : '待开始';
    root.querySelector('[data-status]').textContent = `${status}: ${state.records.size}${total} 条`;
    root.querySelector('[data-detail]').textContent = state.errors.at(-1) || '捕获当前筛选后，直接分页请求列表与批量电话接口。';
    root.querySelector('[data-start]').disabled = state.running;
    root.querySelector('[data-resume]').disabled = state.running || !state.paused;
  }

  function mountPanel() {
    if (!isTargetPage() || document.getElementById(SCRIPT_ID)) return;
    const root = document.createElement('section');
    root.id = SCRIPT_ID;
    root.innerHTML = `
      <style>
        #${SCRIPT_ID}{position:fixed;right:18px;bottom:18px;z-index:2147483647;width:280px;background:#fff;border:1px solid #d9d9d9;border-radius:6px;box-shadow:0 6px 20px rgba(0,0,0,.16);padding:12px;color:#333;font:13px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}
        #${SCRIPT_ID} h3{margin:0 0 8px;font-size:14px}#${SCRIPT_ID} p{margin:6px 0}#${SCRIPT_ID} [data-detail]{color:#666;min-height:38px}#${SCRIPT_ID} .actions{display:flex;gap:6px;margin-top:10px}#${SCRIPT_ID} button{border:0;border-radius:4px;padding:6px 9px;background:#f2f3f5;color:#333;cursor:pointer}#${SCRIPT_ID} button.primary{background:#1677ff;color:#fff}#${SCRIPT_ID} button:disabled{opacity:.5;cursor:not-allowed}
      </style>
      <h3>客资完整电话导出</h3>
      <p data-status>待开始: 0 条</p>
      <p data-detail>捕获当前筛选后，直接分页请求列表与批量电话接口。</p>
      <div class="actions">
        <button class="primary" data-start>导出当前筛选</button>
        <button data-pause>暂停</button>
        <button data-resume>继续</button>
        <button data-download>下载已收集</button>
      </div>`;
    document.documentElement.append(root);
    root.querySelector('[data-start]').addEventListener('click', exportCurrentFilter);
    root.querySelector('[data-pause]').addEventListener('click', () => {
      if (state.running) {
        state.paused = true;
        state.running = false;
        render();
      }
    });
    root.querySelector('[data-resume]').addEventListener('click', resume);
    root.querySelector('[data-download]').addEventListener('click', downloadCsv);
    render();
  }

  patchXhr();
  // Re-wrap XHR if page code replaces it after document-start.
  setInterval(patchXhr, 1_000);
  const mountTimer = setInterval(() => {
    if (isTargetPage() && document.body) {
      mountPanel();
      clearInterval(mountTimer);
    }
  }, 250);
})();
