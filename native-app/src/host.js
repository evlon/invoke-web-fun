/**
 * 这是一个极简的原生消息主机 (Node.js)。
 * 它严格遵守 Chrome Native Messaging 协议。
 */

// ⚠️ 关键点：将所有的调试信息输出到 stderr，而不是 stdout。
function log(message) {
  process.stderr.write(`[Native Host LOG] ${message}\n`);
}

log("Host application started.");

// -----------------------------------------------------------
// 1. 接收消息 (Read from stdin)
// -----------------------------------------------------------

let inputBuffer = Buffer.alloc(0);

process.stdin.on('readable', () => {
    let chunk;
    while ((chunk = process.stdin.read()) !== null) {
        inputBuffer = Buffer.concat([inputBuffer, chunk]);

        // 尝试解析完整的消息
        while (inputBuffer.length >= 4) {
            // Native Messaging 协议: 4字节长度 (小端序)
            const messageLength = inputBuffer.readUInt32LE(0);
            
            // 检查整个消息是否已到达
            if (inputBuffer.length >= 4 + messageLength) {
                const messageJson = inputBuffer.subarray(4, 4 + messageLength).toString('utf8');
                
                log(`Received message: ${messageJson}`);
                
                try {
                    const message = JSON.parse(messageJson);
                    
                    // -----------------------------------------------------------
                    // 2. 发送响应 (Write to stdout)
                    // -----------------------------------------------------------
                    const response = { 
                        status: "success", 
                        message: "Hello from Native Host!",
                        original_data: message.text 
                    };
                    sendMessage(response);

                } catch (e) {
                    log(`Error parsing JSON: ${e.message}`);
                    // 即使出错，也不要向 stdout 乱写
                }

                // 移除已处理的消息
                inputBuffer = inputBuffer.subarray(4 + messageLength);
            } else {
                // 消息不完整，等待更多数据
                break;
            }
        }
    }
});

process.stdin.on('end', () => {
    log('Connection closed by the browser.');
});

process.stdin.on('error', (err) => {
    log(`Stdin error: ${err.message}`);
});


// -----------------------------------------------------------
// Helper: 发送消息到 stdout
// -----------------------------------------------------------
function sendMessage(messageObject) {
    try {
        const messageJson = JSON.stringify(messageObject);
        const messageLength = Buffer.byteLength(messageJson, 'utf8');

        // 1. 4字节小端序长度
        const lengthBuffer = Buffer.alloc(4);
        lengthBuffer.writeUInt32LE(messageLength, 0);

        // 2. 消息体
        const messageBuffer = Buffer.from(messageJson, 'utf8');

        // 写入 stdout
        process.stdout.write(lengthBuffer);
        process.stdout.write(messageBuffer);
        
        log(`Sent response: ${messageJson}`);
        
    } catch (e) {
        log(`Error sending message: ${e.message}`);
    }
}

// 3. Keep Alive Timer
// -----------------------------------------------------------
let keepAliveCount = 0;
const keepAliveTimer = setInterval(() => {
    // 这是一个假的 Keep Alive 机制，确保 Node 进程不会因为没有 I/O 任务而退出。
    // 日志会被写入 stderr，不会干扰 Native Messaging 协议。
    log(`Keep Alive: ${++keepAliveCount}`);

    // 但如果 stdin 已经结束，就没有必要继续计时了
    if (process.stdin.closed) {
        clearInterval(keepAliveTimer);
    }
}, 30000); // 每 30 秒打印一次日志