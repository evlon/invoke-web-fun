const $ = (id) => document.getElementById(id);

function appendLog(line) {
  const el = $('log');
  const maxLines = 1000;
  el.value += (el.value ? '\n' : '') + line;
  const lines = el.value.split('\n');
  if (lines.length > maxLines) {
    el.value = lines.slice(lines.length - maxLines).join('\n');
  }
  el.scrollTop = el.scrollHeight;
}

function setStatus(text) {
  $('status').textContent = text || '';
}

async function refresh() {
  return new Promise((resolve) => {
    chrome.runtime.sendMessage({ __invokeWebFunOptions: true, action: 'get' }, (resp) => {
      const { wsUrl, wsConnected, showInteractions, bgLogLevel } = resp || {};
      if (wsUrl) $('wsUrl').value = wsUrl;
      setStatus(wsConnected ? '已连接' : '未连接');
      $('showInteractions').checked = !!showInteractions;
      $('bgLogLevel').value = bgLogLevel || 'info';
      resolve(resp);
    });
  });
}

$('save').addEventListener('click', () => {
  const wsUrl = $('wsUrl').value.trim();
  chrome.runtime.sendMessage({ __invokeWebFunOptions: true, action: 'save', payload: { wsUrl } }, async () => {
    appendLog(`[Options] 保存地址: ${wsUrl}`);
    await refresh();
  });
});

$('reconnect').addEventListener('click', () => {
  chrome.runtime.sendMessage({ __invokeWebFunOptions: true, action: 'reconnect' }, async () => {
    appendLog('[Options] 请求重连');
    await refresh();
  });
});

$('clear').addEventListener('click', () => {
  $('log').value = '';
});

$('test').addEventListener('click', () => {
  chrome.runtime.sendMessage({ __invokeWebFunOptions: true, action: 'test' }, () => {
    appendLog('[Options] 已发送测试消息 (echo)');
  });
});

$('applyLog').addEventListener('click', async () => {
  const showInteractions = $('showInteractions').checked;
  const bgLogLevel = $('bgLogLevel').value;
  chrome.runtime.sendMessage({ __invokeWebFunOptions: true, action: 'save', payload: { showInteractions, bgLogLevel } }, async () => {
    appendLog(`[Options] 日志设置已更新: interactions=${showInteractions}, level=${bgLogLevel}`);
    await refresh();
  });
});

chrome.runtime.onMessage.addListener((message) => {
  if (message && message.__invokeWebFunLog) {
    appendLog(message.line);
  }
});

refresh();