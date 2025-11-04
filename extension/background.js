// 背景 Service Worker：通过 WebSocket 与本地宿主通信，路由到目标标签页、与内容脚本通信

let ws = null;
let wsUrl = 'ws://localhost:61171/';
let wsConnected = false;
let showInteractions = false; // 是否在 Options 日志中显示消息 JSON
let bgLogLevel = 'info'; // info | debug
let reconnectDelay = 1000;
let pingTimer = null;
const handledRequests = new Set();
const REQUEST_TTL_MS = 60000; // 去重键的生存时间，避免内存泄露

function log(...args) {
  const line = ['[InvokeWebFun]', ...args].map(String).join(' ');
  console.log(line);
  chrome.runtime.sendMessage({ __invokeWebFunLog: true, line });
}

async function loadConfig() {
  const data = await chrome.storage.local.get({ wsUrl, showInteractions, bgLogLevel });
  wsUrl = data.wsUrl || wsUrl;
  showInteractions = !!data.showInteractions;
  bgLogLevel = data.bgLogLevel || 'info';
}

function scheduleReconnect() {
  if (wsConnected) return;
  const delay = Math.min(reconnectDelay, 30000);
  if (bgLogLevel === 'debug') log(`WS reconnect in ${delay}ms`);
  setTimeout(() => connectWs(), delay);
  reconnectDelay = Math.min(delay * 2, 30000);
}

function startPing() {
  stopPing();
  pingTimer = setInterval(() => {
    try { ws?.send(JSON.stringify({ type: 'ping', t: Date.now() })); } catch {}
  }, 15000);
}
function stopPing() {
  if (pingTimer) clearInterval(pingTimer);
  pingTimer = null;
}

async function connectWs() {
  await loadConfig();
  try {
    if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) return;
    ws = new WebSocket(wsUrl);
    ws.onopen = () => {
      wsConnected = true;
      reconnectDelay = 1000;
      log('WS connected to', wsUrl);
      startPing();
    };
    ws.onclose = () => {
      wsConnected = false;
      stopPing();
      log('WS closed');
      scheduleReconnect();
    };
    ws.onerror = (e) => {
      if (bgLogLevel === 'debug') log('WS error', e?.message || String(e));
    };
    ws.onmessage = (ev) => {
      try {
        const msg = JSON.parse(ev.data);
        if (showInteractions) log('RX', ev.data);
        onHostMessage(msg);
      } catch (e) {
        log('WS message parse error', e?.message || String(e));
      }
    };
  } catch (e) {
    log('connectWs exception', e?.message || String(e));
    scheduleReconnect();
  }
}

connectWs();

function sendWs(obj) {
  try {
    if (showInteractions) log('TX', JSON.stringify(obj));
    ws?.send(JSON.stringify(obj));
  } catch (e) {
    log('sendWs error', e?.message || String(e));
  }
}

async function onHostMessage(msg) {
  try {
    const { type, op, requestId, targetUrl, payload } = msg || {};
    if (type !== 'execute') return;
    if (!requestId) {
      log('execute message missing requestId, ignored');
      return;
    }
    // 去重：同一个 requestId 只处理一次（避免多个 WS 客户端或重复分发）
    if (handledRequests.has(requestId)) {
      if (bgLogLevel === 'debug') log('Skip duplicate execute for', requestId);
      return;
    }
    handledRequests.add(requestId);
    setTimeout(() => handledRequests.delete(requestId), REQUEST_TTL_MS);
    // 查找匹配标签页
    const tabs = await chrome.tabs.query({ url: targetUrl });
    if (!tabs || tabs.length === 0) {
      sendWs({ type: 'result', requestId, success: false, error: 'no_matching_tab' });
      return;
    }
    const tab = tabs[0];
    await ensureInjected(tab.id);

    // 向内容脚本派发操作
    const result = await sendToContent(tab.id, { type: 'execute', op, requestId, payload });
    // 返回结果到 Native
    sendWs({ type: 'result', requestId, ...result, executedIn: tab.url });
  } catch (e) {
    log('onHostMessage error', e?.message || String(e));
  }
}

async function ensureInjected(tabId) {
  // 注入内容脚本（幂等）
  try {
    await chrome.scripting.executeScript({
      target: { tabId },
      files: ['contentScript.js']
    });
  } catch (e) {
    // 在MV3中，如果已注入或无法注入可能会抛出错误，忽略非致命错误
    console.warn('[InvokeWebFun] ensureInjected warn', e);
  }
}

function sendToContent(tabId, message) {
  return new Promise((resolve) => {
    console.log("sendToContent", tabId, message);
    chrome.tabs.sendMessage(tabId, message, (response) => {
      resolve(response || { success: false, error: 'no_response' });
    });
  });
}

// 内容脚本 → 背景：转发进度、完成、事件到 WS
chrome.runtime.onMessage.addListener((message, sender) => {
  const { type } = message || {};
  if (!type) return;
  // 进度
  if (type === 'progress') {
    sendWs(message);
    return;
  }
  // 完成
  if (type === 'complete') {
    sendWs(message);
    return;
  }
  // EventSource 数据
  if (type === 'eventsource') {
    sendWs(message);
    return;
  }
});

// Options 页面通信：获取/保存配置、触发重连
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  const { __invokeWebFunOptions } = message || {};
  if (!__invokeWebFunOptions) return;
  const { action, payload } = message;
  (async () => {
    if (action === 'get') {
      const data = await chrome.storage.local.get({ wsUrl, showInteractions, bgLogLevel });
      sendResponse({ wsUrl: data.wsUrl || wsUrl, wsConnected, showInteractions: !!data.showInteractions, bgLogLevel: data.bgLogLevel || 'info' });
      return;
    }
    if (action === 'save') {
      const { wsUrl: newUrl, showInteractions: si, bgLogLevel: lvl } = payload || {};
      const updates = {};
      if (newUrl) { updates.wsUrl = newUrl; wsUrl = newUrl; }
      if (typeof si === 'boolean') { updates.showInteractions = si; showInteractions = si; }
      if (lvl) { updates.bgLogLevel = lvl; bgLogLevel = lvl; }
      if (Object.keys(updates).length) await chrome.storage.local.set(updates);
      if (newUrl) { try { ws?.close(); } catch {} connectWs(); }
      sendResponse({ ok: true });
      return;
    }
    if (action === 'reconnect') {
      try { ws?.close(); } catch {}
      connectWs();
      sendResponse({ ok: true });
      return;
    }
    if (action === 'test') {
      const requestId = Math.random().toString(36).slice(2);
      sendWs({ type: 'echo', requestId, payload: { source: 'options', ts: Date.now() } });
      sendResponse({ ok: true });
      return;
    }
  })();
  return true; // 异步响应
});