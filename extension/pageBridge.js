// 在网页上下文中执行操作：fetch、function、async、eventsource
// 与内容脚本通过 window.postMessage 通信

(function () {
  const isInvokeMsg = (d) => d && d.__invokeWebFun === true;

  async function handleFetch(requestId, payload) {
    try {
      const { fetchOptions = {}, timeout, stream } = payload || {};
      const url = fetchOptions.url;
      if (!url) throw new Error('missing url');

      const options = { ...fetchOptions };
      if (!('credentials' in options)) options.credentials = 'include';

      const controller = new AbortController();
      const to = setTimeout(() => controller.abort(), timeout || 30000);
      options.signal = controller.signal;

      const resp = await fetch(url, options);
      const headersObj = {};
      resp.headers.forEach((v, k) => (headersObj[k] = v));

      // 流式读取：当 payload.stream === true 时，按 event-stream 或文本分块返回
      if (stream) {
        const contentType = resp.headers.get('content-type') || '';
        const reader = resp.body?.getReader?.();
        const decoder = new TextDecoder();
        let buffer = '';
        let index = 0;

        if (reader) {
          while (true) {
            const { value, done } = await reader.read();
            if (done) break;
            buffer += decoder.decode(value, { stream: true });
            // event-stream：按空行分割消息块
            if (contentType.includes('text/event-stream')) {
              let sepIdx;
              while ((sepIdx = buffer.indexOf('\n\n')) >= 0) {
                const block = buffer.slice(0, sepIdx);
                buffer = buffer.slice(sepIdx + 2);
                // 提取 data: 行
                const lines = block.split(/\r?\n/);
                const datas = [];
                for (const ln of lines) {
                  if (ln.startsWith('data:')) datas.push(ln.slice(5).trimStart());
                }
                if (datas.length) {
                  const payloadStr = datas.join('\n');
                  window.postMessage({ __invokeWebFun: true, kind: 'progress', sessionId: requestId, progress: ++index, message: payloadStr }, '*');
                }
              }
            } else {
              // 普通文本分块
              window.postMessage({ __invokeWebFun: true, kind: 'progress', sessionId: requestId, progress: ++index, message: buffer }, '*');
              buffer = '';
            }
          }
          // 处理剩余缓存
          if (buffer) {
            window.postMessage({ __invokeWebFun: true, kind: 'progress', sessionId: requestId, progress: ++index, message: buffer }, '*');
          }
        } else {
          // 不支持 reader 时，回退为一次性文本
          const text = await resp.text();
          window.postMessage({ __invokeWebFun: true, kind: 'progress', sessionId: requestId, progress: ++index, message: text }, '*');
        }
        window.postMessage({ __invokeWebFun: true, kind: 'complete', sessionId: requestId, result: { success: true, data: { streamed: true, status: resp.status, statusText: resp.statusText, headers: headersObj } } }, '*');
        clearTimeout(to);
        return { success: true, data: { streamed: true } };
      }

      let bodyText = await resp.text();
      let body;
      try { body = JSON.parse(bodyText); } catch { body = bodyText; }

      clearTimeout(to);
      return { success: true, data: { status: resp.status, statusText: resp.statusText, headers: headersObj, body } };
    } catch (e) {
      return { success: false, error: e?.message || String(e) };
    }
  }

  async function handleFunction(requestId, payload) {
    try {
      const { functionName, args = [], expectAsync, timeout } = payload || {};
      if (!functionName) throw new Error('missing functionName');
      const fn = functionName.split('.').reduce((obj, key) => (obj ? obj[key] : undefined), window);
      if (typeof fn !== 'function') throw new Error('function_not_found');

      const controller = new AbortController();
      const to = setTimeout(() => controller.abort(), timeout || 5000);

      let result = fn(...args);
      if (expectAsync && result && typeof result.then === 'function') {
        result = await result;
      }
      clearTimeout(to);
      return { success: true, data: result };
    } catch (e) {
      return { success: false, error: e?.message || String(e) };
    }
  }

  // 约定：window[operation](parameters, progressCb) → Promise<result>
  async function handleAsync(sessionId, payload) {
    try {
      const { operation, parameters } = payload || {};
      if (!operation) throw new Error('missing operation');
      const fn = operation.split('.').reduce((obj, key) => (obj ? obj[key] : undefined), window);
      if (typeof fn !== 'function') throw new Error('operation_not_found');

      const progressCb = (progress, message) => {
        window.postMessage({ __invokeWebFun: true, kind: 'progress', sessionId, progress, message }, '*');
      };

      const result = await fn(parameters, progressCb);
      window.postMessage({ __invokeWebFun: true, kind: 'complete', sessionId, result }, '*');
      return { success: true };
    } catch (e) {
      window.postMessage({ __invokeWebFun: true, kind: 'complete', sessionId, result: { success: false, error: e?.message || String(e) } }, '*');
      return { success: false, error: e?.message || String(e) };
    }
  }

  function handleEventSource(sessionId, payload) {
    try {
      const { streamUrl, events = [], autoReconnect } = payload || {};
      if (!streamUrl) throw new Error('missing streamUrl');

      let es = new EventSource(streamUrl);
      const onAny = (event) => (ev) => {
        let data;
        try { data = JSON.parse(ev.data); } catch { data = ev.data; }
        window.postMessage({ __invokeWebFun: true, kind: 'eventsource', sessionId, event, data }, '*');
      };

      // 默认监听 message
      es.onmessage = onAny('message');
      for (const ev of events) {
        es.addEventListener(ev, onAny(ev));
      }

      es.onerror = () => {
        if (autoReconnect) {
          es.close();
          es = new EventSource(streamUrl);
        }
      };

      return { success: true };
    } catch (e) {
      return { success: false, error: e?.message || String(e) };
    }
  }

  window.addEventListener('message', async (event) => {
    const data = event.data || {};
    if (!isInvokeMsg(data) || data.kind !== 'request') return;
    const { op, requestId, payload } = data;

    console.log('handleRequest', op, requestId, payload);
    let resp;
    if (op === 'fetch') {
      resp = await handleFetch(requestId, payload);
    } else if (op === 'function') {
      resp = await handleFunction(requestId, payload);
    } else if (op === 'async') {
      // 异步操作使用 requestId 作为 sessionId
      resp = await handleAsync(requestId, payload);
    } else if (op === 'eventsource') {
      resp = await handleEventSource(requestId, payload);
    } else {
      resp = { success: false, error: 'unknown_op' };
    }

    window.postMessage({ __invokeWebFun: true, kind: 'response', requestId, payload: resp }, '*');
  });
})();