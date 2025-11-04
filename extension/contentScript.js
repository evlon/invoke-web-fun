// 内容脚本：注入页面桥，接受背景消息，转发到页面上下文并返回结果

(function () {
  // 防重复初始化：避免多次注入导致监听器重复与重复执行
  if (window.__invokeWebFunCSInit) {
    return;
  }
  window.__invokeWebFunCSInit = true;
  // 注入页面桥（一次性）
  const BRIDGE_ID = '__invoke_web_fun_bridge__';
  if (!document.getElementById(BRIDGE_ID)) {
    const s = document.createElement('script');
    s.id = BRIDGE_ID;
    s.src = chrome.runtime.getURL('pageBridge.js');
    (document.documentElement || document.head || document.body).appendChild(s);
  }

  // 唯一信道前缀
  const CHANNEL = '__invoke_web_fun__';

  // 背景消息 → 页面桥
  console.log('contentScript: injected');
  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    const { type, op, requestId, payload } = message || {};
    console.log('contentScript: onMessage', type, op, requestId, payload);
    if (type !== 'execute') return;

    // 页面桥请求
    const req = { __invokeWebFun: true, kind: 'request', op, requestId, payload };

    function handleReply(event) {
      const data = event.data || {};
      if (!data || !data.__invokeWebFun || data.kind !== 'response' || data.requestId !== requestId) {
        return;
      }
      window.removeEventListener('message', handleReply);
      sendResponse(data.payload);
    }

    window.addEventListener('message', handleReply);
    window.postMessage(req, '*');
    return true; // 异步响应
  });

  // 页面桥 → 背景：进度、完成、EventSource 数据
  window.addEventListener('message', (event) => {
    const data = event.data || {};
    if (!data || !data.__invokeWebFun) return;
    if (data.kind === 'progress') {
      chrome.runtime.sendMessage({ type: 'progress', sessionId: data.sessionId, progress: data.progress, message: data.message });
    }
    if (data.kind === 'complete') {
      chrome.runtime.sendMessage({ type: 'complete', sessionId: data.sessionId, result: data.result });
    }
    if (data.kind === 'eventsource') {
      chrome.runtime.sendMessage({ type: 'eventsource', sessionId: data.sessionId, event: data.event, data: data.data });
    }
  });
})();