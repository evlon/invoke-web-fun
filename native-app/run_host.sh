#!/bin/bash

# ----------------------------------------------------
# 这是一个启动脚本，用于确保 Node 环境正确设置
# ----------------------------------------------------

# 1. 确保 nvm 路径被正确加载 (如果需要)
export NVM_DIR="$HOME/.nvm"
[ -s "$NVM_DIR/nvm.sh" ] && \. "$NVM_DIR/nvm.sh"

# 2. 核心执行命令：使用您指定版本的 Node 来运行脚本
# $@ 代表传递给脚本的所有参数（即 JSON 文件中的 "args" 内容）

# 使用 exec 代替 node 直接运行，以确保 bash 进程被替换为 node 进程，
# 从而简化 I/O 管道管理。
exec /Users/cnevlon/.nvm/versions/node/v20.19.4/bin/node /Volumes/data/repos/invoke-web-fun/native-app/src/host.js "$@"

# 注意：使用 exec 后，脚本会在这里结束，由 Node 进程接管。