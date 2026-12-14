<div align="center">

<img src="design/brand/banner/pinekin-readme-banner.jpg" width="100%" alt="Pinekin — 换个地方，继续思考。">

本地优先的跨 App 会话中转桌面工具：读取你在各家 AI 客户端里的对话，整理成一份通用接续文件，带到下一个 App 里接着聊。

![version](https://img.shields.io/badge/version-0.1.0-4b5563)
![platform](https://img.shields.io/badge/platform-macOS%20优先-111827)
![electron](https://img.shields.io/badge/Electron-44-47848f)
![license](https://img.shields.io/badge/license-MIT-2563eb)

[快速开始](#快速开始) · [支持的来源](#支持的来源) · [数据与隐私](#数据与隐私) · [开发](#开发与验证) · [文档](#文档)

</div>

---

## 它解决什么问题

在 Codex 里聊到一半想换到 NewMax，或者想把 Claude Code 的一段排查记录交给另一个 Agent，通常只能手动复制粘贴，角色、顺序和上下文很容易丢。Pinekin 直接读取已授权客户端的本地会话，按原文生成一份**不绑定目标 App 的 Markdown 接续文件**，复制后粘贴到任何支持文件附件的 App 即可。

```mermaid
flowchart LR
  A[连接来源 App] --> B[浏览和查找会话]
  B --> C[按需读取正文]
  C --> D[复制接续文件]
  D --> E[粘贴到目标 App 继续]
```

它**不是**档案库：默认不复制、不保存对话正文；也不会自动新建会话、自动发送或生成摘要。

**跨 App 往返（实机待验收）**：通过「更多 → 原生历史迁移（高级）」建立关联后，把两端都连接为来源并刷新。在有新消息的一端打开「更多 → 关联会话」，选中对方会话，核对工作区、双方新增条数和节选。保存新增文本，手动添加到对方已有会话并发送。核实收到后，在原面板点击「确认对方已收到」，下次只导出这个方向尚未确认的消息。若显示打开按钮，它只请求定位，不发送文件。

「保存迁移后新增文本」仍从最初迁入时算起，不受确认进度影响。普通文件复制不会建立关联。详见[执行计划与验收脚本](docs/conversation-relay.md)。

**[MCP 只读分享（实验）](docs/mcp.md)**：在有工作区的主会话中选择「更多 → MCP 只读分享」，可向 Codex 或 Claude Code 分享当前会话，也可以逐条勾选同一工作区的其他会话（合计最多 20 条），供标题搜索、最近上下文、增量读取和简报查询。另提供 Qwen Code、DeepSeek Harness 的实验配置，尚未在对应客户端验收。默认关闭，15 分钟自动过期；可选「管理长期配对」，在可信客户端配置一次，每次读取仍需授权当前会话。

**在其他 App 继续**：页头先按目标 App 展示已有分支、原生项目选择或 MCP 授权；「更多接续方式」保留手动关联和文件操作；不会在选择方式时自动投递。原文件快捷入口保留。

**已有会话直接接力**：无需原生迁移。在「更多 → 关联会话 → 关联已有会话」选择另一个 App 的已授权会话，核对两端后确认。只跟踪之后的新增消息，不复制旧记录。如果对方需要旧上下文，请先手动传递完整接续文件。

**工作状态**：在跨 App 对话中展开各分段，查看任务方向、人工确认位置，以及附原文编号的目标、决策、待办和产物线索。

**跨 App 对话**：在侧栏搜索已关联且仍授权的对话，按来源和分支分页查看消息。只有双方迁入前缀均能核实时才折叠重复内容，可随时回到来源查看全文。

**工作简报**：在「在其他 App 继续 → 预览工作简报」查看本地规则整理的目标、约束、决策、下一步、问题、进度和原文出处。即使尚未关联也能使用，保存不会标记为已送达。

**人工接力**：在有新增消息的关联会话里保存开发或审查任务，手动交给另一端，核实后确认收到。接收方完成工作后从反方向保存接力结果、交回并确认；最后由发起方核对并验收。不会自动启动 Agent 或执行历史指令。

**交接时间线与本地摘录**：在「关联会话」展开交接时间线，按分支核对迁移与最近确认。选中一条关联后可单独保存带原文编号的短摘录，不推进确认进度。

## 核心特性

- **一键接续**：把完整可读历史打包成一个 `.md` 接续文件复制到剪贴板，保留角色、原文与读取说明；不用选目标，也不会打开其他 App。
- **七类来源**：NewMax、Cindy、Claude Code、Codex、DeepSeek Harness、WorkBuddy、Qwen Code，在侧栏统一浏览与搜索。
- **长会话也能读**：列表只读元数据，点开才解析正文；长会话分段加载，不按总大小或消息条数拒读。详情提供底部居中的向下箭头与 160px 下沿渐隐，减少浮层附近的文字干扰；到底后移除下沿渐隐，保留完整末尾。记录末尾以铺满阅读区底部的松林远山线稿收尾，透明背景与四边渐隐融入界面，小貂缩小并以淡色轮廓融入原木与草坡，不再居中摆放固定宽小图；仅标记当前记录边界，不表示来源回答已经完成。
- **本地优先**：只读取你授权的固定位置，不搜遍磁盘，不上传云端。
- **只读安全**：macOS SQLite 走系统沙箱；Windows 新增内置只读 VFS 组件，原生验收待完成。历史 Markdown 经白名单渲染，不执行任何历史命令或 HTML。
- **状态如实**：不支持、损坏或超限的会话会标注原因；部分可读不冒充完整，复制成功也不等于目标已接收。

## 快速开始

1. 打开 Pinekin，点击侧栏 **连接 App**，打开对应卡片的开关即完成授权；关闭开关撤销该 App 的所有位置，不删除原会话。
2. 在会话列表中浏览，或按 `Cmd+K` / `Ctrl+K` 搜索标题等元数据。
3. 点开一条会话阅读正文；macOS／Windows 点击右上角 **复制接续文件**，Linux 点击 **保存接续文件**。
4. 切到目标 App，把文件粘贴、拖入或上传为附件，继续对话。

> [!NOTE]
> 文件复制在 macOS 与 Windows 实现（Windows 经系统 PowerShell 写入文件剪贴板）；Linux 主按钮直接保存完整文件，更多菜单在各平台都保留保存入口。NewMax／Cindy 在 Windows 开放连接与自定义位置，通过内置组件读取运行中的 WAL 数据库；本批 Windows 原生构建与交互尚待验证，Linux 仍禁用数据库连接。真实跨 App 文件粘贴效果仍在验收中，详见 [通用接续文件](docs/context-handoff.md)。

### 接续方式

| 方式 | 入口 | 内容 | 适用场景 |
| --- | --- | --- | --- |
| 复制接续文件 | macOS／Windows 页头主按钮 | 完整可读历史 + 接续说明 | 粘贴到支持文件附件的 App |
| 保存完整接续文件 | Windows／Linux 页头主按钮；各平台更多菜单 | 与上面相同的文件 | 手动拖入／上传 |
| 导出聊天记录 | 更多菜单 | 当前已读文本 | 存档或分享当前片段 |
| 原生历史迁移（高级） | 更多菜单 | 在目标客户端创建会话 | macOS：Codex／NewMax；Linux、Windows：NewMax，需兼容正式接口 |
| 保存迁移后新增文本 | 已关联的目标会话 → 更多 | 核对迁入历史后仅导出后续可读消息 | 手动带回原会话 |

接续文件上限 64 MiB，超出时明确报错，不静默截断；文件预算也不等于模型上下文。原生迁移保留备份、预演、回读和失败回滚，但实机验收未全部通过，见 [原生目标机制](docs/native-targets.md)。

## 支持的来源

| 来源 | 自动查找位置 | 正文支持范围 |
| --- | --- | --- |
| NewMax | `~/.newmax/newmax.db`、`NEWMAX_USER_DATA_DIR` | 普通主会话，支持按所属工作区路径筛选；隐私、分叉、非 App 会话不支持 |
| Cindy | `Cindy` / `CindyGlobal` 下的账号库 | 普通桌面会话当前问答；支持按明确的项目目录筛选，普通对话运行目录不作项目；分叉、协作、远程、隐藏会话不支持 |
| Claude Code | `~/.claude/projects` 或单项目目录 | 当前文件单根父链；不追读父文件，压缩日志不支持；按日志自报的工作目录筛选，`subagents/` 子会话折叠在主会话下 |
| Codex | `sessions`、`archived_sessions` | 当前文件内主／子会话；普通及压缩日志支持按自报工作目录筛选；跨文件继承历史不追读 |
| DeepSeek Harness | `~/.dsh/sessions`、`DSH_HOME`；其他位置手动选择 | v4 独立主会话问答文本，普通及压缩日志支持按会话头工作目录筛选；不是 DeepSeek 网页聊天 |
| WorkBuddy | `.workbuddy/projects` | 本地普通主会话，支持按历史记录自报的首个工作目录筛选（字段核对本机 5.9.3）；不等同原 App 显式工作区分类，不按存储目录名猜测归属；分叉、压缩、重发回退不支持 |
| Qwen Code | `.qwen/projects` | 独立主会话单根父链，支持按根记录工作目录筛选；分叉、子会话、压缩不支持 |

- 显示数量是授权位置内**排除已知不支持条目后**的会话数，不是客户端全部记录；过滤不删除原件。
- 当前搜索只覆盖标题等元数据，不是全文搜索。
- 七类来源共用运行时上下文投影：身份、环境、IDE 等已知前置包装不进入问答和接续文件。

每类来源的路径、版本契约与限制见 [来源直读](docs/source-browser.md)、[国内来源契约](docs/domestic-sources.md) 和 [统一上下文规则](docs/source-context-projection.md)。

Pinekin Engine 0.3.1 已向宿主提供 Codex、Qwen Code、WorkBuddy 和 DeepSeek Harness 的统一记录接口，并修复 Electron 自带旧 Node 的多帧 Zstandard 读取兼容。Harness 首批仅含问答文本，不迁移推理、工具或附件；普通运行态事件按官方契约省略，未知事件和历史表面替换仍保守拒绝，不能将 App 文本阅读能力等同于引擎完整兼容。构建与边界见 [引擎说明](docs/engine.md)。

## 数据与隐私

- **不扫描**：未授权时不读取任何客户端目录、主目录或凭据；文件选择框由主进程控制。
- **不留存正文**：浏览时正文只在内存中；普通使用仅持久化 `connections.json` 中的连接位置。
- **接续文件是明文**：复制时会在 `userData/clipboard-handoffs/` 保存 `.md` 副本（文件 `0600`、目录 `0700`），以保证之后仍可粘贴；它和系统剪贴板都不是加密存储。
- **安全保存**：完整接续文件与当前聊天文本共用临时文件写入、关闭后逐字节回读验证再发布，不直接截断旧文件；检查时拒绝最终符号链接。清理只删除身份匹配的本次临时文件和空目录，不递归删除，身份变化时保留并警告。新建要求文件系统支持硬链接，否则明确失败。临时明文残留、并发路径替换及 Windows 实机边界见 [保存安全说明](docs/context-handoff.md#资源与隐私)。
- **只读数据库**：macOS 通过 `sandbox-exec` 禁止写入与网络；Windows 新增固定版本原生组件，在文件打开与内存映射层强制只读，禁止创建／删除副文件。两者都使用固定白名单 SQL，不复制整库；Windows 原生验收尚未完成。**请不要手动删除 WAL 等副文件。**
- **不执行内容**：不沿日志中的路径或附件读取其他文件，不执行历史命令，HTML 以源码文字显示。

完整的存储位置、配额与回滚规则见 [通用接续文件](docs/context-handoff.md) 和 [架构与能力边界](docs/architecture.md)。

## 平台支持

| 能力 | macOS | Linux | Windows |
| --- | :---: | :---: | :---: |
| 日志类来源浏览（Claude Code、Codex 等） | ✅ | 未实机验收 | 未实机验收 |
| SQLite 来源直读（NewMax、Cindy） | ✅ | 暂不支持 | 已接入，待原生验收 |
| 复制接续文件到剪贴板 | ✅ | 用保存代替 | ✅ |
| 原生历史迁移（高级） | Codex／NewMax | NewMax | 暂不支持 |

Windows 在日志来源浏览、阅读和保存完整接续文件之外，新增 NewMax／Cindy 活跃数据库读取实现，尚待本批原生验证；Windows 的原生迁移只接入 NewMax 正式协议（命名管道，仅虚拟机内用合成数据验证），Codex 仍未支持；没有已接入原生目标时隐藏迁移与目标设置入口。CI 已配置 macOS／Windows 双平台测试、Engine 构建与 Windows x64 NSIS 测试包生成，**配置不等于运行通过或安装包验收完成**。安装、升级、路径、缩放和协议投递仍需 Windows 原生验收，详见 [Windows 适配与验收](docs/windows-support.md)。

## 已知限制

- **接续效果未逐一实测**：接续文件粘贴进各目标 App 后的接续效果，还没有逐个客户端验收。
- **原生迁移只搬文本**：只承接普通主会话的 user / assistant 文本，不迁移附件、推理、工具调用、权限和分支树；目标桌面展示与下一轮对话尚未实机验收，NewMax 的会话定位仍不稳定。
- **部分会话不可读**：Cindy 的分叉／协作会话、DeepSeek 网页版聊天暂不支持。
- **不会自动脱敏**：接续文件原样保留历史内容，发送前请自行检查敏感信息。
- **仅 Apple 芯片**：目前只提供 Apple 芯片 DMG。`npm run dist:mac:signed` 产出 Developer ID 签名并公证的分发包（需本机证书与 `.env.signing`）；`npm run dist:mac` 产出的自用包仅 ad-hoc 签名，首次打开需在「隐私与安全性」中放行；没有自动更新。见 [macOS 打包](docs/macos-packaging.md)。

开发计划见 [接入路线](docs/roadmap.md)。

## 开发与验证

`npm run test:turn-lab`：在 macOS 上通过临时 NewMax 库、安装版 Codex CLI 和本地模拟模型端点验证三轮交接，不需要 API 密钥。详见 [MCP 验收边界](docs/mcp.md)。

`npm run test:relay-lab` 在 macOS 上使用显式指定的开发构建和安装包做隔离双向回读，不访问日常会话；参数和未覆盖的窗口验收见[接续验证](docs/conversation-relay.md)。

需要 Node.js 22.15+（建议 24.22）和 npm。SQLite 组件构建还需要 macOS Command Line Tools（仅合成协议测试）或 Windows x64 Visual Studio C++ Build Tools。首次测试／开发／构建会下载并核对固定版本 SQLite 官方源码，后续复用校验通过的缓存；应用运行时不下载，也不要求用户安装 SQLite。

```bash
npm ci
npm run dev            # 启动桌面开发版
npm run test:coverage  # 单元测试与覆盖率
npm run build          # typecheck + 构建
npm run test:e2e       # Playwright 桌面 E2E
npm run dist:mac       # 打包 Apple 芯片 DMG（ad-hoc 签名）
npm run dist:win       # 在 Windows 打包 x64 NSIS 测试安装包，未配置分发签名
```

| 改动范围 | 需要执行 |
| --- | --- |
| 任意改动 | 相关最小测试 → `npm run typecheck` |
| 核心逻辑或界面 | 再加 `npm run test:coverage` |
| IPC／桌面流程 | 再加 `npm run build && npm run test:e2e` |

E2E 只使用合成数据和隔离的 userData，替换文件选择框与系统剪贴板；`STAITHE_TEST_BACKGROUND=1` 让测试窗口全程隐藏、不抢前台。贡献约束见 [AGENTS.md](AGENTS.md)。

技术栈：Electron 44 · React 19 · TypeScript · Vite · Vitest · Playwright。Electron 保持 `sandbox`、`contextIsolation`、具名 preload API 与 IPC 参数校验。

## 文档

| 主题 | 文档 |
| --- | --- |
| 架构 | [架构与能力边界](docs/architecture.md) · [目标能力](docs/target-capabilities.md) · [接入路线](docs/roadmap.md) |
| 来源 | [来源直读](docs/source-browser.md) · [国内来源](docs/domestic-sources.md) · [上下文投影](docs/source-context-projection.md) |
| 接续 | [通用接续文件](docs/context-handoff.md) · [原生目标](docs/native-targets.md) · [NewMax 接续](docs/newmax-target.md) · [Codex 项目列表](docs/codex-project-catalog.md) |
| 界面 | [界面设计](docs/ui-design.md) · [空占位规范](docs/empty-states.md) · [连续圆角](docs/continuous-corners.md) · [图标](docs/app-icon.md) |
| 档案 | [档案格式与资源限制](docs/import-formats.md) · [Codex 格式](docs/codex-import.md) |
| 发布 | [macOS 打包](docs/macos-packaging.md) · [Windows 适配与验收](docs/windows-support.md) |
| 核验 | [NewMax／Claude 核验](docs/newmax-claude-local-validation-2026-10-17.md) · [Cindy／DeepSeek 核验](docs/cindy-deepseek-local-validation-2026-10-17.md) · [品牌兼容](docs/pinekin-rename-verification.md) |

<details>
<summary><b>已有档案（兼容入口）</b></summary>

旧版档案功能保留在兼容界面，可通过原有本地深链访问，不与实时来源计数混合，也不自动删除已有档案：

- 文件选择 → 只读预览 → 确认后保存原件与文本档案；取消不落盘。
- 支持 Staithe v1/v2、Ember v1、NewMax 白名单快照、Claude Code JSONL、Cindy 未加密分享包与本地快照、Codex 日志、DeepSeek Harness v4 日志。
- 内容散列去重、损失报告，原件与记录原子发布到 `imports/<sha256>/`。
- 导出文本包／Markdown 均是手动文本交接，不是目标会话创建或原生恢复。
- `npm run import:local` 仅为历史开发批次工具，默认预演，`--confirm` 才保存。

原件、记录和连接配置均为本机明文。格式细节见 [档案格式](docs/import-formats.md)。

</details>

<details>
<summary><b>兼容身份</b></summary>

项目原名 Staithe，GitHub 仓库现为 `newmax-ai/pinekin`。品牌已改为 Pinekin，安装身份与历史数据格式保持兼容，不耦合修改 NewMax 主仓库。

- 显示名 Pinekin，包名 `@newmax-ai/pinekin`，安装身份 `ai.newmax.staithe` 保留。
- 默认 userData 沿用系统 appData 下的 `@newmax-ai/ember`，不自动搬迁。
- 开发隔离支持 `STAITHE_DATA_DIR`，兼容 `EMBER_DATA_DIR`，打包版忽略二者。
- 文本包 `staithe.session` v1/v2，兼容 `ember.session` v1；深链 `newmax-staithe://session/<本地ID>`，兼容 `newmax-ember://`。开发模式不注册系统协议。
- 内部桥仍为 `window.staithe`，旧 `staithe:*` 接口不变。
- 演示内容仅在测试夹具；旧演示档案不展示，也不自动删除。

</details>

## 许可

Pinekin 采用 [MIT 许可证](LICENSE)，版权声明为 `Copyright (c) 2026 newmax-ai`。第三方依赖和素材遵循各自的许可证及归属声明，其中文字 Logo 字体子集来自 Fraunces（SIL OFL 1.1，见 `src/renderer/src/assets/fonts/OFL.txt`）；README 中提到的客户端名称属于相应权利人，不表示品牌背书。

Pinekin 是项目采用的品牌名，不代表已完成商标、域名或排他性审查。
