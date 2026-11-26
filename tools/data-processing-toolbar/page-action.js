(() => {
  'use strict';
  const CHANNEL = 'data-processing-toolbar:v1';
  const MARKER = 'data-processing-tool-action';
  const tools = globalThis.DATA_PROCESSING_TOOLS.filter(tool => tool.matches.test(location.href));
  if (!tools.length) return;

  const states = new Map();
  const buttons = new Map();
  let mountQueued = false;

  function normalizedText(element) {
    return (element?.innerText || element?.textContent || '').replace(/\s+/g, ' ').trim();
  }

  function findAnchor(tool) {
    return [...document.querySelectorAll(tool.mount.selector)].find(element => {
      if (element.hasAttribute(MARKER)) return false;
      return normalizedText(element) === tool.mount.text;
    }) || null;
  }

  function setButtonText(button, text) {
    const textElement = [...button.querySelectorAll('span')].find(element => normalizedText(element) === button.dataset.originalText)
      || button.querySelector('span:last-child');
    if (textElement) {
      if (normalizedText(textElement) !== text) textElement.textContent = text;
      return;
    }
    button.append(document.createTextNode(text));
  }

  function progressText(state) {
    return state.total == null ? `${state.count} 条` : `${state.count}/${state.total} 条`;
  }

  function buttonView(tool, state) {
    if (!state) return { text: '连接中…', action: null, title: '等待页面数据工具就绪' };
    if (state.busy && state.canPause) {
      return { text: `导出中 ${progressText(state)}（点击暂停）`, action: 'pause', title: state.detail || '点击后将在当前请求完成时暂停' };
    }
    if (state.busy) return { text: '正在暂停…', action: null, title: state.detail || '等待当前请求完成' };
    if (state.canResume) {
      return { text: `继续导出（已 ${state.count} 条）`, action: 'resume', title: state.detail || '从未完成的页面继续' };
    }
    return { text: tool.startLabel || '开始处理', action: 'start', title: state.detail || `${tool.name}：使用页面当前筛选条件` };
  }

  function render(tool) {
    const button = buttons.get(tool.id);
    if (!button?.isConnected) return;
    const view = buttonView(tool, states.get(tool.id));
    button.dataset.action = view.action || '';
    button.setAttribute('aria-disabled', String(!view.action));
    button.style.cursor = view.action ? 'pointer' : 'default';
    button.style.opacity = view.action ? '' : '0.55';
    button.title = view.title;
    setButtonText(button, view.text);
  }

  function send(tool, action) {
    window.postMessage({ channel: CHANNEL, direction: 'command', tool: tool.id, action }, location.origin);
  }

  function activate(tool, event) {
    event.preventDefault();
    event.stopPropagation();
    const action = buttons.get(tool.id)?.dataset.action;
    if (action) send(tool, action);
  }

  function createButton(tool, anchor) {
    const button = anchor.cloneNode(true);
    button.setAttribute(MARKER, tool.id);
    button.removeAttribute('data-click-bid');
    button.removeAttribute('data-extend');
    button.setAttribute('role', 'button');
    button.setAttribute('tabindex', '0');
    button.dataset.originalText = tool.mount.text;
    button.addEventListener('click', event => activate(tool, event));
    button.addEventListener('keydown', event => {
      if (event.key === 'Enter' || event.key === ' ') activate(tool, event);
    });
    if (tool.mount.placement === 'after') anchor.after(button);
    else anchor.before(button);
    buttons.set(tool.id, button);
    render(tool);
  }

  function mount() {
    mountQueued = false;
    for (const tool of tools) {
      const current = document.querySelector(`[${MARKER}="${CSS.escape(tool.id)}"]`);
      if (current) {
        buttons.set(tool.id, current);
        render(tool);
        continue;
      }
      const anchor = findAnchor(tool);
      if (anchor) createButton(tool, anchor);
    }
  }

  function queueMount() {
    if (mountQueued) return;
    mountQueued = true;
    queueMicrotask(mount);
  }

  window.addEventListener('message', event => {
    if (event.source !== window || event.origin !== location.origin) return;
    const message = event.data;
    if (message?.channel === CHANNEL && message.direction === 'template-request' && message.tool === 'dianping-customers') {
      fetch(chrome.runtime.getURL('assets/opportunity-import-template.xlsx'))
        .then(response => {
          if (!response.ok) throw new Error(`HTTP ${response.status}`);
          return response.arrayBuffer();
        })
        .then(template => window.postMessage({ channel: CHANNEL, direction: 'template-response', tool: message.tool, requestId: message.requestId, template }, location.origin))
        .catch(() => window.postMessage({ channel: CHANNEL, direction: 'template-response', tool: message.tool, requestId: message.requestId, error: '无法读取导出模板，请重新加载插件' }, location.origin));
      return;
    }
    const tool = tools.find(candidate => candidate.id === message?.tool);
    if (message?.channel !== CHANNEL || message.direction !== 'status' || !tool || !message.state) return;
    states.set(tool.id, message.state);
    render(tool);
  });

  new MutationObserver(queueMount).observe(document.documentElement, { childList: true, subtree: true });
  queueMount();
  for (const tool of tools) send(tool, 'status');
})();
