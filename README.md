# YouTube 对话文章生成器

把一条 YouTube 视频，变成一篇可读的**对话体中文文章**，并支持**章节级 5W1H 结构化总结**。

输入一个 YouTube 链接（可附带一段自然语言要求）→ 后端 best-effort 抓取视频字幕（失败自动回退）→ 调用 Gemini 流式生成章节化中文文章并**实时渲染**→ 对每个章节点击 `[5W1H]` 即可获得 Who / What / When / Where / Why / How 的结构化摘要。

整个应用部署在单个 **Cloudflare Worker** 上：后端用 [Hono](https://hono.dev) 提供 API，前端为零框架原生 TypeScript（Vite 构建），会话上下文由 **Durable Object（SQLite-backed）** 持久化。

- **在线演示**：`<部署后回填>`
- **GitHub 仓库**：`<部署后回填>`

---

## 目录

- [功能特性](#功能特性)
- [整体架构](#整体架构)
- [如何获取和处理 YouTube 字幕](#如何获取和处理-youtube-字幕)
- [如何调用 Gemini 并实现流式输出](#如何调用-gemini-并实现流式输出)
- [如何根据用户生成要求影响输出结果](#如何根据用户生成要求影响输出结果)
- [如何实现章节级 5W1H 总结](#如何实现章节级-5w1h-总结)
- [主要工程取舍与亮点](#主要工程取舍与亮点)
- [本地开发](#本地开发)
- [部署](#部署)
- [项目结构](#项目结构)
- [已知限制](#已知限制)

---

## 功能特性

| 特性 | 说明 |
| --- | --- |
| **流式生成** | 文章边生成边推送、边渲染，无需等待整篇完成，体验接近打字机效果。 |
| **章节化** | 强约束模型用 `## 章节标题` 组织内容，文章天然分章，便于阅读与定位。 |
| **章节级 5W1H** | 每个章节可单独生成结构化的 Who / What / When / Where / Why / How 摘要。 |
| **用户自定义要求** | 可选填一段自然语言要求（任务类型 / 输出风格 / 目标受众 / 约束条件），影响生成结果。 |
| **字幕三级回退** | InnerTube → HTML 解析 → 硬编码兜底，保证在 Worker 抓取受限时 demo 依旧可跑。 |

---

## 整体架构

```
浏览器（原生 TS + Vite + marked）
  │  POST /api/generate {url, requirements}      —— SSE 流
  ▼
Cloudflare Worker（Hono）
  ├─ youtube.ts   解析 videoId → InnerTube / HTML 抓字幕 → 回退硬编码
  ├─ SessionStore（Durable Object）  initSession：存 videoId / 字幕 / 要求
  ├─ gemini.ts    streamGenerateContent?alt=sse，边转发边累积全文
  └─ 流结束        chapters.ts 解析 ## 章节 → DO.saveArticle
  │  POST /api/summary {sessionId, chapterId}    —— 只传两个 ID
  ▼
  └─ DO.getSession + getChapter → gemini.ts 结构化 5W1H(responseSchema) → JSON
```

API 一览：

| 方法 | 路径 | 用途 | 响应 |
| --- | --- | --- | --- |
| `POST` | `/api/generate` | 抓字幕 + 流式生成文章 | `text/event-stream`（SSE） |
| `POST` | `/api/summary` | 章节级 5W1H 总结 | `application/json` |
| `GET`  | `/api/health` | 健康检查 | `application/json` |

---

## 如何获取和处理 YouTube 字幕

字幕抓取实现于 [`src/services/youtube.ts`](src/services/youtube.ts)，采用 **best-effort 三级回退，全程不重试、快速失败**。

### 1. 解析 videoId

先用正则从各种链接形态（`watch?v=` / `embed/` / `shorts/` / `youtu.be/`）中提取 11 位 id，并额外用 `URL.searchParams.get("v")` 双保险，最后统一用 `^[a-zA-Z0-9_-]{11}$` 校验：

```ts
const VIDEO_ID_RE =
  /(?:youtube\.com\/(?:watch\?v=|embed\/|shorts\/)|youtu\.be\/)([a-zA-Z0-9_-]{11})/;
```

### 2. 三级回退抓取

| 级别 | 路径 | 做法 |
| --- | --- | --- |
| ① 主路径 | **InnerTube** | `POST https://www.youtube.com/youtubei/v1/player?prettyPrint=false`，body 带 `context.client`（`WEB`）与 `videoId`，取 `captions.playerCaptionsTracklistRenderer.captionTracks[0].baseUrl`。 |
| ② 兜底 | **HTML 解析** | 抓取 `watch?v=` 页面 HTML，正则提取 `ytInitialPlayerResponse` 后同样取首条字幕轨道。 |
| ③ 最终兜底 | **硬编码字幕** | 前两级都失败时，按 videoId 查表返回内置字幕（见 [`src/data/fallbackSubtitles.ts`](src/data/fallbackSubtitles.ts)），未命中则用通用默认文本。 |

每个网络请求都带浏览器 UA / `Accept-Language` / `Referer` 头，并加 `cf: { cache: "bypass" }` 绕过缓存。抓取结果统一为 `{ text, source: "youtube" | "fallback", title? }`，其中 `source` 会通过 SSE 的 `session` 事件回传给前端，用于提示「是否使用了兜底字幕」。

### 3. json3 解析为纯文本

拿到字幕轨道后追加 `&fmt=json3` 请求，将 json3 的 `events[].segs[].utf8` 拼接成纯文本，并过滤空事件、压缩空白、对连续重复行去重：

```ts
function parseJson3(data: Json3): string {
  const lines: string[] = [];
  for (const event of data.events ?? []) {
    if (!event.segs) continue;
    const line = event.segs.map((s) => s.utf8 ?? "").join("").replace(/\s+/g, " ").trim();
    if (!line || lines[lines.length - 1] === line) continue; // 空行 / 连续去重
    lines.push(line);
  }
  return lines.join(" ").trim();
}
```

### 4. 为什么采用兜底策略（工程取舍）

Cloudflare Worker 的出口 IP 段经常被 YouTube 识别并拦截，字幕抓取在生产环境下**成功率并不稳定**（约 50%–80% 概率失败）。

我们没有实现「完整 TCP Socket + HTTP CONNECT + TLS 代理穿透（如 webshare 住宅代理）」来强行绕过——那样工程复杂度高、ROI 低，反而可能**降低 demo 的稳定性**。因此采取更务实的方案：**best-effort 抓取 + 硬编码兜底**，确保无论抓取是否成功，链路始终能跑通并产出结果，同时向前端透明地标注字幕来源。

---

## 如何调用 Gemini 并实现流式输出

Gemini 调用实现于 [`src/services/gemini.ts`](src/services/gemini.ts)，模型为 **`gemini-2.5-flash-lite`**。

### 服务端：解析 SSE 并逐块转发

文章生成调用 `streamGenerateContent?alt=sse`，通过请求头 `x-goog-api-key` 鉴权：

```
POST https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-lite:streamGenerateContent?alt=sse
x-goog-api-key: ${GEMINI_API_KEY}
```

`streamArticle()` 是一个 async generator：用 `res.body.getReader()` 逐块读取，按行解析 `data:` 帧，从 `candidates[0].content.parts[0].text` 取出文本增量并 `yield`，遇到 `finishReason === "STOP"` 结束。读取时保留可能不完整的残行留待下次拼接，避免截断。

Worker 入口 [`src/index.ts`](src/index.ts) 在 Hono 的 `streamSSE` 回调中消费这个 generator，把每个增量作为 SSE 事件转发给前端，并同步累积全文用于随后的章节解析：

```ts
let full = "";
for await (const chunk of streamArticle(c.env, subtitle.text, requirements, subtitle.title)) {
  full += chunk;
  await stream.writeSSE({ event: "chunk", data: JSON.stringify({ text: chunk }) });
}
```

服务端向前端发送的 SSE 事件类型：

| 事件 | 时机 | 数据 |
| --- | --- | --- |
| `session` | 抓完字幕、创建会话后 | `{ sessionId, subtitleSource }` |
| `chunk`   | 每个文本增量 | `{ text }` |
| `done`    | 全文生成 + 章节解析完成 | `{ chapters: [{ id, title }] }` |
| `error`   | 任意阶段出错 | `{ message }` |

**全程保持 SSE 协议**：任何阶段（抓字幕 / 创建会话 / Gemini 流）出错都不会直接 `throw` 断连，而是在 `streamSSE` 内 try/catch，写一个 `error` 事件后正常关闭流。

### 前端：ReadableStream 累积并实时渲染

前端 [`web/src/api.ts`](web/src/api.ts) 用 `fetch` + `response.body.getReader()` 读取字节流，按空行 `\n\n` 分帧、解析出 `{event, data}` 后分发到对应回调。`chunk` 事件的文本被累积成完整 Markdown，每次都用 `marked` **全量重渲染**到容器（见 [`web/src/render.ts`](web/src/render.ts)），简单稳健地实现打字机式实时输出。

---

## 如何根据用户生成要求影响输出结果

用户在表单里填写的可选自然语言要求，通过 Gemini 的 `systemInstruction` 注入，实现于 [`src/services/prompts.ts`](src/services/prompts.ts) 的 `buildArticleSystemInstruction()`。

系统指令由**固定基底 + 可选约束段落**组成：基底规定「资深中文科技编辑、对话体、必须用 `## ` 划分章节」等硬规则；用户要求则被包装为一段「可选约束」，明确覆盖**任务类型 / 输出风格 / 目标受众 / 约束条件**四个维度：

```
【用户可选要求】以下为用户提出的自然语言要求，请在合理范围内参考
（可能涉及任务类型 / 输出风格 / 目标受众 / 约束条件）：
{用户输入}
注意：这些要求不一定需要全部覆盖，但你的输出不得超出该范围，也不得与上述基础规则冲突。
```

这条约束的关键在于「**不一定全覆盖，但不得超出范围**」——既让用户要求真正影响结果，又避免它与基底规则冲突或让模型跑偏。若用户没有填写要求，这段约束不会被注入。

---

## 如何实现章节级 5W1H 总结

5W1H 的核心思路是：**服务端保存本次生成的完整上下文，前端只需传两个 ID，不重传全文**。

### 1. Durable Object 保存会话上下文

[`src/durable/SessionStore.ts`](src/durable/SessionStore.ts) 是一个 SQLite-backed 的 Durable Object，单一职责地持久化单次会话：`sessionId`、`videoId`、`subtitle`（字幕）、`requirements`（用户要求）、`article`（全文）、`chapters`（章节数组）、`createdAt`。它只做存取、不调用 Gemini，public async 方法即 RPC：

- `initSession()`：抓完字幕后写入字幕与要求；
- `saveArticle()`：文章流结束后回填全文与解析出的章节；
- `getSession()` / `getChapter(chapterId)`：读取会话与单个章节。

章节由 [`src/services/chapters.ts`](src/services/chapters.ts) 按 `## ` 切分，`id` 使用**稳定序号**（`chapter-1` / `chapter-2` …），刻意不用中文标题 slug，避免转义、重复标题、前后端不一致等问题。

### 2. 前端只传 sessionId + chapterId

收到 `done` 事件后，前端根据返回的 `chapters`（含稳定 `id`）在每个 `h2` 章节标题旁注入 `[5W1H]` 按钮。点击时只发送两个 ID：

```jsonc
POST /api/summary
{ "sessionId": "...", "chapterId": "chapter-2" }
```

### 3. 服务端结构化输出

服务端从 DO 取出会话与目标章节，构造上下文（**当前章节内容 + 章节标题列表 + 截断后的全局字幕 + 用户要求**，全局上下文限制在 2000 字符内，避免塞超长全文），调用非流式 `generateContent`，并用 `responseMimeType: "application/json"` + `responseSchema` 强制结构化输出。schema 固定六个必填字符串字段：

```ts
const FIVE_W_ONE_H_SCHEMA = {
  type: "object",
  properties: {
    who:  { type: "string" }, what:  { type: "string" }, when: { type: "string" },
    where:{ type: "string" }, why:   { type: "string" }, how:  { type: "string" },
  },
  required: ["who", "what", "when", "where", "why", "how"],
};
```

> 注：Gemini 的 `responseSchema` 仅支持 `type` / `properties` / `required` / `items` / `enum`，不支持 `additionalProperties` / `oneOf` / `anyOf`，故 schema 保持精简。

前端拿到 JSON 后，在该章节下方以固定的六行格式（Who / What / When / Where / Why / How）渲染，并缓存结果避免重复请求。

---

## 主要工程取舍与亮点

- **Durable Object 而非 KV**：会话上下文需要强一致（写入后立即可读），DO 比最终一致的 KV 更贴合「单会话强一致上下文」的诉求。
- **Markdown `##` 章节而非 JSON 流**：流式解析未闭合的 JSON 复杂且渲染体验差；用 Markdown 章节流式渲染更顺滑，5W1H 再单独做结构化输出。
- **零框架原生 TS + marked**：前端不引入 React/Vue，用原生 TypeScript + 极小体积的 `marked`，简洁优雅、契合 demo 体量。
- **三级字幕回退**：InnerTube → HTML → 硬编码，保证 Worker 抓取受限时 demo 依旧稳定可跑。
- **全程 SSE 协议**：错误也走 `error` 事件而非断流，前端有统一、可读的错误处理。
- **稳定的 `chapter-N` id**：章节 id 用序号而非标题 slug，前后端定位一致、无转义与重复困扰。

---

## 本地开发

前置：Node.js 18+，一个 Gemini API Key（免费额度可从 <https://ai.google.dev> 获取）。

```bash
# 1. 安装依赖
npm install

# 2. 配置本地密钥（.dev.vars 已在 .gitignore 中，不会入仓）
cp .dev.vars.example .dev.vars
# 编辑 .dev.vars，填入：GEMINI_API_KEY=你的key

# 3. 启动本地开发（wrangler dev）
npm run dev
```

> 本地开发时 `wrangler dev` 会读取 `.dev.vars` 中的 `GEMINI_API_KEY`。前端资源需先构建到 `dist/`（`npm run build`），或按需在开发中自行调整调试方式。

---

## 部署

部署到 Cloudflare Workers：

```bash
# 构建前端 + 部署 Worker（等价于 npm run deploy）
npm run build
wrangler deploy
```

**密钥管理（重要）**：`GEMINI_API_KEY` **必须**通过 secret 注入，**不要**写入 `wrangler.jsonc`：

```bash
wrangler secret put GEMINI_API_KEY
# 按提示粘贴你的 key
```

`wrangler.jsonc` 中已配置好：`assets`（`dist/` 目录、SPA 回退、`run_worker_first: ["/api/*"]`）、Durable Object 绑定 `SESSION_STORE`，以及 SQLite-backed DO 的 `migrations`（`new_sqlite_classes: ["SessionStore"]`）。

---

## 项目结构

```
.
├── wrangler.jsonc                 # Worker + assets + Durable Object + migrations 配置
├── vite.config.ts                 # 前端构建（root: web → dist/）
├── package.json                   # scripts：dev / build / deploy
├── .dev.vars.example              # 本地密钥模板（拷贝为 .dev.vars）
├── src/                           # —— Worker 后端 ——
│   ├── index.ts                   # Hono 入口、路由（generate / summary / health）、导出 SessionStore
│   ├── types.ts                   # Env / SessionContext / Chapter / FiveW1H 等共享类型
│   ├── durable/
│   │   └── SessionStore.ts        # Durable Object：initSession / saveArticle / getSession / getChapter
│   ├── services/
│   │   ├── youtube.ts             # videoId 解析 + 三级字幕抓取 + json3 解析
│   │   ├── gemini.ts              # streamArticle（流式文章）+ generateSummary（结构化 5W1H）
│   │   ├── prompts.ts             # 文章 / 5W1H 的 systemInstruction 与 prompt，注入用户要求
│   │   └── chapters.ts            # 按 ## 解析 Markdown 章节，稳定 chapter-N id
│   └── data/
│       └── fallbackSubtitles.ts   # 硬编码兜底字幕 + 查表
└── web/                           # —— 前端（原生 TS + Vite）——
    ├── index.html
    └── src/
        ├── main.ts                # 表单提交、编排、状态管理
        ├── api.ts                 # 消费 /api/generate（SSE）与 /api/summary
        ├── render.ts              # 用 marked 全量重渲染 Markdown
        ├── summary.ts             # 5W1H 面板：请求、渲染、缓存
        ├── types.ts               # 前端共享类型
        └── styles.css             # 排版样式
```

---

## 已知限制

- **Worker 抓取 YouTube 字幕不稳定**：Cloudflare 出口 IP 常被 YouTube 拦截，InnerTube / HTML 两级抓取可能失败——这也是内置硬编码兜底字幕的原因。命中兜底时前端会通过 `subtitleSource` 得到提示。硬编码样本目前主要覆盖 `xRh2sVcNXQ8`，其余未命中的视频会使用通用默认文本。
- **Gemini 免费额度限制**：免费 key 存在 RPM / RPD 速率与日请求上限，高频调用可能被限流；文章生成已设 `maxOutputTokens`，5W1H 用低 temperature 保证稳定。
- **单会话上下文**：每个 Durable Object 实例只承载一次会话，`getSession()` 返回该会话的完整上下文；页面刷新后需重新生成。
```