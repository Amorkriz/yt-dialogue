# YouTube 对话文章生成器（Cloudflare Worker + Gemini）

> 本文档为项目的设计与实现方案，记录整体架构、关键技术约定、模块拆分、任务分解、风险缓解与被否决的替代方案，供理解与维护参考。

## 目标与整体链路

输入 YouTube 链接 + 可选自然语言要求 → best-effort 抓字幕（InnerTube → HTML 兜底 → 硬编码兜底）→ 创建会话（Durable Object）→ Gemini 流式生成 Markdown 章节化中文文章 → 前端实时渲染 → 每章节 `[5W1H]` 按钮基于服务端上下文返回结构化 Who/What/When/Where/Why/How。

```
浏览器(原生 TS + Vite)
  │ POST /api/generate {url, requirements}        (SSE 流)
  ▼
Worker (Hono)
  ├─ youtube.ts: 解析 videoId → InnerTube/HTML 抓字幕 → 回退硬编码
  ├─ SessionStore(DO): initSession(存 videoId/字幕/要求)
  ├─ gemini.ts: streamGenerateContent?alt=sse，边转发边累积全文
  └─ 流结束: chapters.ts 解析章节 → DO.saveArticle
  │ POST /api/summary {sessionId, chapterId}      (只传 ID)
  ▼
  └─ DO.getSession → gemini.ts 结构化 5W1H(responseSchema) → JSON
```

## 关键技术约定（已核实）

- **Gemini**：`POST https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-lite:streamGenerateContent?alt=sse`，头 `x-goog-api-key: ${GEMINI_API_KEY}`。SSE 行 `data: {json}`，增量文本 `candidates[0].content.parts[0].text`，结束判断 `finishReason==="STOP"`。5W1H 用 `generationConfig.responseMimeType="application/json"` + `responseSchema`（仅支持 type/properties/required/items/enum，**不支持 additionalProperties/oneOf/anyOf**）。用户要求经 `systemInstruction.parts[].text` 注入。Worker 内 `fetch` 加 `cf:{cache:"bypass"}`，用 ReadableStream reader 逐块读，勿缓冲全量。
- **Cloudflare**：`wrangler.jsonc` 用 `assets`（`directory:"./dist"`, `binding:"ASSETS"`, `not_found_handling:"single-page-application"`, `run_worker_first:["/api/*"]`）+ DO binding + `migrations:[{tag:"v1", new_sqlite_classes:["SessionStore"]}]`；`compatibility_date` 用近日日期。DO 继承 `cloudflare:workers` 的 `DurableObject`，public 方法即 RPC，用 `ctx.storage.sql` 持久化。免费计划已支持 SQLite-backed DO。
- **YouTube**：videoId 正则 `/(?:youtube\.com\/(?:watch\?v=|embed\/|shorts\/)|youtu\.be\/)([a-zA-Z0-9_-]{11})/`。主路径 InnerTube `POST https://www.youtube.com/youtubei/v1/player?prettyPrint=false`（body `{context:{client:{clientName:"WEB",clientVersion:"2.20260101.00.00"}},videoId}`，带 UA/Accept-Language/Referer 头）→ 取 `captions.playerCaptionsTracklistRenderer.captionTracks[].baseUrl` → `baseUrl+"&fmt=json3"` 解析 `events[].segs[].utf8`。失败不重试，立即回退；对外发请求施加 `AbortController` 超时（6s），挂起即快速回退。

## 模块拆分（清晰、单一职责）

```
/
├── wrangler.jsonc          # Worker + assets + DO + migrations
├── vite.config.ts          # 前端构建 → dist/
├── tsconfig.json           # Worker 侧
├── package.json            # scripts: dev / build / deploy
├── README.md               # 提交说明文档
├── docs/DESIGN.md          # 本设计文档
├── src/                    # —— Worker 后端 ——
│   ├── index.ts            # Hono app、路由、导出 SessionStore
│   ├── types.ts            # Env、SessionContext、Chapter、FiveW1H 等共享类型
│   ├── durable/SessionStore.ts  # DO：initSession/saveArticle/getSession/getChapter
│   ├── services/youtube.ts      # videoId 解析 + 字幕抓取 + json3 解析 + 回退
│   ├── services/gemini.ts       # streamArticle() + generateSummary()
│   ├── services/prompts.ts      # 文章 prompt + 5W1H prompt + 用户要求注入
│   ├── services/chapters.ts     # Markdown ## 章节解析 → Chapter[]
│   └── data/fallbackSubtitles.ts# 硬编码字幕(xRh2sVcNXQ8) + 查表
└── web/                    # —— 前端 ——
    ├── index.html
    └── src/
        ├── main.ts         # 入口：表单、发起生成、编排
        ├── api.ts          # fetch /api/generate(SSE 消费)、/api/summary
        ├── render.ts       # Markdown→HTML 增量渲染
        ├── summary.ts      # 5W1H 面板展开/请求/固定格式渲染 + 章节按钮注入
        └── styles.css      # 清爽排版
```

## 关键实现约定

### YouTube 字幕服务
- `parseVideoId(url)`：正则 + `URL.searchParams.get('v')` 双保险，校验 11 位。
- `fetchSubtitle(videoId)`：三级回退——InnerTube（带浏览器头，`cf:{cache:"bypass"}`）→ 取首条 captionTrack.baseUrl → `+"&fmt=json3"` → `parseJson3()`（过滤无 segs 事件、拼接 `utf8`、连续去重）；失败回退 HTML 解析 `ytInitialPlayerResponse`；再失败回退硬编码。返回 `{text, source:'youtube'|'fallback', title?}`。**不重试**，所有外发 fetch 加超时中止，挂起即快速回退。

### Gemini 服务 + Prompt
- `buildArticleSystemInstruction(requirements?)`：角色=资深中文科技编辑，产出对话体文章，**必须用 `## 章节标题` 组织章节**；用户自然语言要求作为「可选约束（任务类型/风格/受众/约束）」附加，明确“不一定全覆盖、但不得超出范围”。
- `streamArticle(env, subtitle, requirements)`：调用 `streamGenerateContent?alt=sse`，async generator 逐块 yield 文本增量。
- `generateSummary(env, chapter, globalContext)`：非流式 `generateContent`，带 `responseMimeType+responseSchema`（who/what/when/where/why/how 均 required string）。

### 章节解析
- `parseChapters(markdown)`：按 `^##\s+` 切分，**`id` 用稳定序号 `chapter-1`/`chapter-2`/…，禁止用中文标题 slug**（避免转义、重复标题、前后端不一致）。

### SessionStore（Durable Object）
- SQLite 建表 `sessions(id, sessionId, videoId, subtitle, requirements, article, chapters, createdAt)`。
- RPC：`initSession({sessionId,videoId,subtitle,requirements})`（表内显式保存 `sessionId` 字段，便于调试）、`saveArticle(article, chapters)`、`getSession()`、`getChapter(chapterId)`。DO 只做存取，不调用 Gemini。

### Worker 路由
- `POST /api/generate`（`streamSSE`）：解析 → 抓字幕 → `sessionId=crypto.randomUUID()` → `initSession` → 先发 `event:session {sessionId, subtitleSource}` → 迭代 `streamArticle` 累积并逐块发 `event:chunk {text}` → `parseChapters` → `saveArticle` → 发 `event:done {chapters:[{id,title}]}`。
- **全程保持 SSE 协议**：任何阶段出错都在回调内 try/catch，写 `event:error {message}` 后正常关闭流，**不直接 throw 中断连接**。
- `POST /api/summary`：**前端只传 `{sessionId, chapterId}`，不传任何正文** → `getSession()`+`getChapter()` → 上下文构造优先级：当前章节内容 + 章节列表 + 必要的全局字幕/文章上下文（过长截断）+ 用户要求 → `generateSummary` → `c.json(FiveW1H)`。
- `GET /api/health` 健康检查；静态资源由 assets 的 `run_worker_first` 机制处理。

### 前端
- `api.generate`：`fetch` + `ReadableStream` 读 SSE（按 `\n\n`/`event:`/`data:` 解析，分发 session/chunk/done/error）。
- `render`：累积 Markdown，每次 chunk 用 `marked` 全量重渲染；**流式过程中只渲染，不提前注入按钮、不提前请求总结**。
- **收到 `done` 后**，按返回的 `chapters` 数组（含稳定 `id`）为对应 `h2` 注入 `[5W1H]` 按钮，`data-chapter-id` 取自 done 数组（**不自行猜测/生成 id**）。
- `summary`：点击 → `fetchSummary(sessionId, chapterId)`（只传两个 ID）→ 固定格式展开 Who/What/When/Where/Why/How 面板，含加载/错误态与结果缓存。

## 风险与缓解
- **YouTube 抓取 Worker IP 被拦（50–80%）**：三级回退（InnerTube→HTML→硬编码），不重试、超时快速回退；SSE 回传 `subtitleSource` 让前端提示“已用兜底字幕”。
- **Gemini 免费额度（15 RPM / 1000 RPD）**：demo 足够；控制 `maxOutputTokens`，5W1H 用低 temperature 保稳定。
- **章节解析与 5W1H 定位错位**：强约束 Gemini 用 `## ` 标题；`parseChapters` 以标题为界；前端按同一顺序索引，5W1H 传 chapterId 对齐。
- **流式转发缓冲/断流**：`cf:{cache:"bypass"}`、返回 `text/event-stream`、逐块 `writeSSE`；前端按分隔符稳健解析残帧。
- **DO 免费计划**：使用 SQLite-backed（`new_sqlite_classes`），避免旧 KV 后端在免费计划不可用。
- **Secret 管理**：`GEMINI_API_KEY` 一律用 `wrangler secret put` 注入，**不写入 `wrangler.jsonc` 的 `vars`、不入仓**；本地开发用 `.dev.vars`（已 `.gitignore`）。

## 被否决的替代方案
- **完整 TCP Socket + HTTP CONNECT + TLS 代理穿透 webshare**：工程复杂度高、ROI 低，且 demo 稳定性不增反降；采用 best-effort + 硬编码兜底。
- **Workers KV 存会话**：最终一致性、不如 DO 贴合“单会话强一致上下文”；采用 Durable Object。
- **让 Gemini 直接输出章节化 JSON 流**：流式解析未完成 JSON 复杂、渲染体验差；采用 Markdown `##` 章节，流式渲染更顺滑，5W1H 再单独结构化。
- **React/Vue 前端**：过重；采用原生 TS + Vite + 轻量 `marked`，契合“简洁优雅、忌臃肿”。
- **手写 Markdown 解析器**：易出错、维护成本高；用成熟极小体积的 `marked`，保持代码简洁可靠。
