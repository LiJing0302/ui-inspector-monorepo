const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

const source = fs.readFileSync(path.join(__dirname, '../adapters/dianping.js'), 'utf8');
const LIST = '/nibmp/mva/gateway-proxy/consumer/h5/newgetconsumerlist';
const PHONE = '/nibmp/mva/gateway-proxy/consumer/h5/batchgetoriginphone';
const channel = 'data-processing-toolbar:v1';

function fixture(handler, options = {}) {
  const listeners = [], calls = [], statuses = [], downloads = [];
  const origin = 'https://e.dianping.com';
  let activeTab = options.initialTab || '全部';
  const testTimeout = (callback, delay) => {
    const timer = setTimeout(callback, delay);
    if (delay >= 10000) timer.unref();
    return timer;
  };
  const context = { location: { origin }, Blob, ArrayBuffer, console, setTimeout: testTimeout, clearTimeout, setInterval() {}, requestAnimationFrame: callback => setTimeout(callback, 0), getComputedStyle: () => ({ display: 'block', visibility: 'visible' }) };
  context.window = context;
  context.addEventListener = (name, fn) => { if (name === 'message') listeners.push(fn); };
  context.removeEventListener = (name, fn) => { const index = listeners.indexOf(fn); if (index !== -1) listeners.splice(index, 1); };
  context.DATA_PROCESSING_XLSX = { async createWorkbook(template, phones) { return new Blob([JSON.stringify(phones)]); } };
  let pageWindow;
  context.postMessage = message => {
    if (message.direction === 'status') statuses.push(message.state);
    if (message.direction === 'template-request') {
      const error = options.templateError?.();
      queueMicrotask(() => context.postMessage({ channel, direction: 'template-response', tool: message.tool, requestId: message.requestId, ...(error ? { error } : { template: new ArrayBuffer(0) }) }));
    }
    for (const listener of [...listeners]) listener({ source: pageWindow, origin, data: message });
  };
  context.URL = { createObjectURL(blob) { downloads.push(blob); return 'blob:test'; }, revokeObjectURL() {} };
  context.document = {
    createElement: () => ({ click() {} }),
    querySelectorAll: selector => {
      if (selector === '.mtdu-tabs-item') {
        return (options.tabs || ['全部', '跟进中']).map(title => ({
          classList: { contains: name => name === 'mtdu-tab-active' && activeTab === title },
          querySelector: () => ({ textContent: title }),
          click() {
            activeTab = title;
            const xhr = new context.XMLHttpRequest(); xhr.open('POST', LIST);
            xhr.send(JSON.stringify({ pageNo: 3, pageSize: 2, filter: 'selected', status: options.tabStatus?.[title] ?? null }));
          }
        }));
      }
      return [{ innerText: '查询', getBoundingClientRect: () => ({ width: 1, height: 1 }), getAttribute: () => null, click() {
        activeTab = '全部';
        if (options.removeTabAfterQuery) options.tabs = ['全部'];
        const xhr = new context.XMLHttpRequest(); xhr.open('POST', LIST); xhr.send(JSON.stringify({ pageNo: 3, pageSize: 2, filter: 'selected', status: null }));
      } }];
    }
  };
  context.XMLHttpRequest = class {
    open(method, url) { this.url = url; }
    setRequestHeader() {}
    send(body) {
      const payload = JSON.parse(body); calls.push({ url: this.url, payload });
      // The website's own query is used only for capturing the filter.
      if (payload.pageNo === 3) return;
      Promise.resolve().then(() => handler(this.url, payload)).then(result => {
        this.status = result.status || 200; this.responseText = result.rawBody ?? JSON.stringify(result.body); this.onload?.();
      }).catch(() => this.onerror?.());
    }
  };
  vm.createContext(context);
  pageWindow = vm.runInContext('window', context);
  vm.runInContext(source, context);
  const send = action => context.postMessage({ channel, direction: 'command', tool: 'dianping-customers', action });
  const wait = async predicate => {
    for (let i = 0; i < 200; i++) { if (predicate()) return; await new Promise(resolve => setTimeout(resolve, 5)); }
    throw new Error(`timed out; last status ${JSON.stringify(statuses.at(-1))}`);
  };
  return { calls, statuses, downloads, send, wait };
}

test('captures filters and exports all pages with matching phone numbers', async () => {
  const app = fixture((url, payload) => url === LIST
    ? { body: { total: 3, list: payload.pageNo === 1 ? [{ consumerid: 1, mtShopId: '12345678901234567' }, { consumerid: 2 }] : [{ consumerid: 3, mtShopId: 42 }] } }
    : { body: { consumerId2phoneMap: { 1: '13800000001', 2: '138****0002', 3: '13800000003' } } });
  app.send('start');
  await app.wait(() => app.statuses.at(-1)?.label === '导出完成');
  assert.deepEqual(app.calls.map(call => call.payload.pageNo || call.payload.consumerids), [3, 1, '1,2', 2, '3']);
  assert.equal(app.calls[1].payload.filter, 'selected');
  assert.equal(app.statuses.at(-1).count, 3);
  assert.deepEqual(JSON.parse(await app.downloads[0].text()), [{ phone: '13800000001', mtShopId: '12345678901234567' }, { phone: '13800000003', mtShopId: '42' }]);
  assert.match(app.statuses.at(-1).detail, /已导出 2 条，跳过 1 条/);
});

test('pause waits for current page and resume continues at the next page', async () => {
  let release;
  const pending = new Promise(resolve => { release = resolve; });
  const app = fixture(async (url, payload) => {
    if (url === LIST && payload.pageNo === 1) { await pending; return { body: { total: 3, list: [{ consumerid: 1 }, { consumerid: 2 }] } }; }
    if (url === LIST) return { body: { total: 3, list: [{ consumerid: 3 }] } };
    return { body: { consumerId2phoneMap: {} } };
  });
  app.send('start'); await app.wait(() => app.calls.length === 2);
  app.send('pause'); release();
  await app.wait(() => app.statuses.at(-1)?.label === '已暂停');
  assert.equal(app.statuses.at(-1).count, 2);
  app.send('resume'); await app.wait(() => app.statuses.at(-1)?.label === '导出完成');
  assert.deepEqual(app.calls.filter(call => call.url === LIST).map(call => call.payload.pageNo), [3, 1, 2]);
  assert.match(app.statuses.at(-1).detail, /跳过 3 条/);
});

test('failed phone request pauses and retry does not lose completed pages', async () => {
  let failed = false;
  const app = fixture((url, payload) => {
    if (url === LIST) return { body: { total: 3, list: payload.pageNo === 1 ? [{ consumerid: 1 }, { consumerid: 2 }] : [{ consumerid: 3 }] } };
    if (payload.consumerids === '3' && !failed) { failed = true; return { status: 403, body: {} }; }
    return { body: { consumerId2phoneMap: {} } };
  });
  app.send('start'); await app.wait(() => app.statuses.at(-1)?.label === '已暂停');
  assert.equal(app.statuses.at(-1).count, 2);
  app.send('resume'); await app.wait(() => app.statuses.at(-1)?.label === '导出完成');
  assert.equal(app.statuses.at(-1).count, 3);
});

test('template failure can be retried without fetching the completed list again', async () => {
  let fail = true;
  const app = fixture(url => url === LIST
    ? { body: { total: 1, list: [{ consumerid: 1 }] } }
    : { body: { consumerId2phoneMap: { 1: '13800000001' } } },
  { templateError() { if (fail) { fail = false; return '模板读取失败'; } return ''; } });
  app.send('start');
  await app.wait(() => app.statuses.at(-1)?.label === '已暂停');
  assert.match(app.statuses.at(-1).detail, /模板读取失败/);
  app.send('resume');
  await app.wait(() => app.statuses.at(-1)?.label === '导出完成');
  assert.deepEqual(app.calls.map(call => call.payload.pageNo || call.payload.consumerids), [3, 1, '1']);
  assert.deepEqual(JSON.parse(await app.downloads[0].text()), [{ phone: '13800000001', mtShopId: '' }]);
});

test('preserves numeric mtShopId beyond JavaScript safe integer range', async () => {
  const app = fixture(url => url === LIST
    ? { rawBody: '{"total":1,"list":[{"consumerid":1,"mtShopId":12345678901234567}]}' }
    : { body: { consumerId2phoneMap: { 1: '13800000001' } } });
  app.send('start');
  await app.wait(() => ['导出完成', '已暂停'].includes(app.statuses.at(-1)?.label));
  if (app.statuses.at(-1).label === '已暂停') {
    assert.match(app.statuses.at(-1).detail, /门店 ID 超出浏览器安全整数范围/);
    assert.equal(app.downloads.length, 0);
  } else {
    assert.equal(JSON.parse(await app.downloads[0].text())[0].mtShopId, '12345678901234567');
  }
});

test('restores selected status after query and uses its request for every export page', async () => {
  const app = fixture((url, payload) => url === LIST
    ? { body: { total: 3, list: payload.pageNo === 1 ? [{ consumerid: 1 }, { consumerid: 2 }] : [{ consumerid: 3 }] } }
    : { body: { consumerId2phoneMap: {} } },
  { initialTab: '跟进中', tabStatus: { 跟进中: 'test-follow-up' } });
  app.send('start');
  await app.wait(() => app.statuses.at(-1)?.label === '导出完成');
  const listCalls = app.calls.filter(call => call.url === LIST);
  assert.deepEqual(listCalls.map(call => [call.payload.pageNo, call.payload.status]), [
    [3, null], [3, 'test-follow-up'], [1, 'test-follow-up'], [2, 'test-follow-up']
  ]);
});

test('pauses instead of exporting all customers if selected status disappears', async () => {
  const app = fixture(() => { throw new Error('unexpected export request'); },
    { initialTab: '跟进中', removeTabAfterQuery: true });
  app.send('start');
  await app.wait(() => app.statuses.at(-1)?.label === '已暂停');
  assert.match(app.statuses.at(-1).detail, /未找到状态标签“跟进中”/);
  assert.equal(app.calls.length, 1);
  assert.equal(app.downloads.length, 0);
  app.send('resume');
  await app.wait(() => app.calls.length === 2 && app.statuses.at(-1)?.label === '已暂停');
  assert.match(app.statuses.at(-1).detail, /未找到状态标签“跟进中”/);
  assert.equal(app.downloads.length, 0);
});
