# 本机 MCP 只读分享（实验）

在有明确工作区的普通会话中选择「更多 → MCP 只读分享」，确认标题与工作区，再选 Codex 或 Claude Code。打开面板不授权。默认只分享当前会话，也可显式勾选同工作区的额外会话，限 15 分钟，含授权期间继续增加的可读历史。退出、重新载入、断开任意来源或点「停止分享」会撤销。撤销不删除对方已接收的内容。

在可信的本机客户端使用面板里的临时配置（Codex：TOML，Claude Code：JSON），从显示的同一工作目录启动。需要可以执行 `node` 的环境。不要把配置写入共享项目或版本库；用完删除客户端里的临时项。桥接命令为 `node scripts/pinekin-mcp.mjs` 加调用方和本机套接字，密钥通过环境变量传入。配置只在首个面板里显示；丢失时停止后重新授权。Pinekin 不写客户端配置、不联网，客户端如何处理或上传上下文由用户自行判断。

## 一次配对，按次授权

「管理长期配对」只建立连接身份，不授予访问。将一次性显示的私钥配置仅保存在可信客户端的个人配置里，不要分享到代码仓库、日志或聊天中。Pinekin 在 userData 下的私有 `mcp-<caller>.pair.json` 中保存公钥、端点与 RSA-OAEP 加密的临时授权，不保存客户端私钥。每次选择具体会话授权后，已配对的 stdio 进程会在工具调用时重新读取临时端点。停止分享、过期、退出、断开来源后，旧端点失效；重新授权不会沿用游标。解除配对后应删除客户端里的旧配置。不是后台自动授权，也不是系统级进程认证。最近 20 次成功调用仅在当前授权期内记录工具名，可在面板刷新查看。

## 扩展目标（2026-12-14）

- Qwen Code：依据官方《Connect Qwen Code to tools via MCP》的本地 stdio 配置，生成 `mcpServers` JSON；DeepSeek Harness：依据 `deepseek-ai/deepseek-harness` 的 `packages/mcp/mcp-client/README.md`，生成一个 `@deepseek-ai/dsh-mcp-client` 配置项数组，供确认兼容后人工合入相应作用域。二者仅验证桥接，不表示客户端真实接收。未自动设置目录，不要将密钥保存到项目仓库。
- Cindy 官方仓库说明和 WorkBuddy 桌面任务文档提到 MCP，但本次没有核实对应桌面版本的本地配置、项目定位与撤销契约，保留通用文件路径。四个目标均未开放原生历史写入；MCP 读取不等于官方迁入事务。

## P10 模型请求链路验收

`npm run test:turn-lab` 要求 macOS、可用的 SQLite 只读组件和 PATH 中的 Codex CLI。使用临时 HOME、CODEX_HOME、合成 NewMax SQLite 库与只监听回环地址的测试端点。在测试目录内持久化一条线程，第一轮后关闭 App Server 并重新启动，使用 `thread/resume` 核对线程 ID、工作目录和此前的标记；Pinekin 的短期授权维持有效。通过同一线程的三次 `turn/start`，核对来源随机标记不在首次输入中、MCP 结果按调用 ID 进入后续请求、增量工具不重发旧消息、撤权后新标记不可读。已发送的旧上下文不会从目标线程抹除。测试程序指定工具并回显标记，不证明真实模型理解、主动检索、桌面选中或真实用户授权。

## P11 同项目多会话授权

默认仅当前会话；「选择同项目会话」从最近 100 个候选中额外勾选最多 19 条，同一次只对一个客户端、一个精确目录授权 15 分钟。`mcpGrantProject` 独立校验条目 ID、连接和目录，不递归授权，不包含日后新建的会话。`pinekin_list_projects` 仅列本次授权工作区。查询返回临时 `ref`，`pinekin_get_context` / `pinekin_get_conversation` 可按 `ref` 读单条分段，`pinekin_get_latest_context` 取最近更新的授权项；游标绑定会话。`pinekin_get_handoff` 取可追溯简报，`pinekin_get_decisions` / `pinekin_get_pending_tasks` 提取用户消息开头的线索，不作任务事实或执行授权。重新授权后所有旧标识失效。

## 能力与边界

- 独立 stdio 桥支持 MCP 经典 `initialize`、`notifications/initialized`、`ping`、`tools/list` 和 `tools/call`，协议最高协商至 `2025-11-25`。只在 macOS/Linux 开放本地 Unix 套接字，Windows 未支持。
- `pinekin_search_conversations` 与 `pinekin_find_context` 只匹配显式授权的标题和来源；`pinekin_get_context` 返回首页；`pinekin_get_changes` 传上次返回的 `cursor` 续读，`hasMore` 为假后仍可用最后一次游标取新增。每页至多 50 条、16000 个 UTF-16 单元；跨页消息按 `position`、`offset` 拼接。游标仅在当前授权内有效，最多保留 256 个，历史变化须重读。沿用来源文本读取预算和过滤规则，附件、工具权限和运行状态不转移。
- 主进程提供 `mcpStatus`、`mcpGrant`、`mcpStop`、`mcpPairs`、`mcpPair`、`mcpForget` 具名入口。调用方标签和工作目录仅防止配置串用，不是进程身份认证；实际授权凭据是临时密钥，持有配置的同用户进程可能模拟调用方。默认关闭，不落盘保存密钥或正文，不允许工具指定文件路径、任意会话 ID、写入或执行历史。
- 2026-12-14 在隔离目录运行 `node_modules/.bin/vitest run --config verification/vitest.mcp.config.ts`：Codex CLI 0.140.0 通过临时线程直接调用 `pinekin_get_context` 读回合成标记；Claude Code 2.1.319 只验证 `mcp list` 连接状态。Electron 隔离用例用面板生成的 Claude Code 配置启动真实 Node 子进程，读取后撤销。未调用实际模型，未验证 Claude Code 自身读回或正式安装包。
