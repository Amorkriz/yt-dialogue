/**
 * 后端 API 客户端。
 *
 * - generate(): POST /api/generate，读取 text/event-stream 流式响应，
 *   按 SSE 帧（event: xxx\n + data: {...}\n\n）解析并分发到回调。
 * - fetchSummary(): POST /api/summary，返回章节级 5W1H。
 */

import type {
  DonePayload,
  FiveW1H,
  GenerateHandlers,
  SessionPayload,
} from "./types";

/** 单个已解析的 SSE 帧 */
interface SSEFrame {
  event: string;
  data: string;
}

/** 将一段完整的 SSE 帧文本解析为 {event, data} */
function parseFrame(raw: string): SSEFrame | null {
  let event = "message";
  const dataLines: string[] = [];

  for (const line of raw.split("\n")) {
    if (line.startsWith("event:")) {
      event = line.slice(6).trim();
    } else if (line.startsWith("data:")) {
      // 规范：冒号后若有一个空格需去除，多行 data 以 \n 拼接
      dataLines.push(line.slice(5).replace(/^ /, ""));
    }
    // 其余字段（id/retry/注释）忽略
  }

  if (dataLines.length === 0) return null;
  return { event, data: dataLines.join("\n") };
}

/** 安全 JSON 解析，失败返回 null */
function safeParse<T>(text: string): T | null {
  try {
    return JSON.parse(text) as T;
  } catch {
    return null;
  }
}

/** 把一帧分发到对应 handler */
function dispatch(frame: SSEFrame, handlers: GenerateHandlers): void {
  switch (frame.event) {
    case "session": {
      const payload = safeParse<SessionPayload>(frame.data);
      if (payload) handlers.onSession(payload);
      break;
    }
    case "chunk": {
      const payload = safeParse<{ text: string }>(frame.data);
      if (payload && typeof payload.text === "string") {
        handlers.onChunk(payload.text);
      }
      break;
    }
    case "done": {
      const payload = safeParse<DonePayload>(frame.data);
      if (payload) handlers.onDone(payload);
      break;
    }
    case "error": {
      const payload = safeParse<{ message: string }>(frame.data);
      handlers.onError(payload?.message ?? "生成失败，请稍后重试");
      break;
    }
    default:
      // 未知事件，忽略
      break;
  }
}

/**
 * 发起流式生成请求，逐帧解析 SSE 并回调。
 * 网络/HTTP 异常统一走 onError。
 */
export async function generate(
  url: string,
  requirements: string,
  handlers: GenerateHandlers,
): Promise<void> {
  let response: Response;
  try {
    response = await fetch("/api/generate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url, requirements }),
    });
  } catch {
    handlers.onError("网络请求失败，请检查连接后重试");
    return;
  }

  if (!response.ok || !response.body) {
    handlers.onError(`请求失败（HTTP ${response.status}）`);
    return;
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });

      // 以空行（\n\n）分帧；兼容 \r\n\r\n
      const normalized = buffer.replace(/\r\n/g, "\n");
      const frames = normalized.split("\n\n");
      // 最后一段可能是残帧，留待下次拼接
      buffer = frames.pop() ?? "";

      for (const raw of frames) {
        if (!raw.trim()) continue;
        const frame = parseFrame(raw);
        if (frame) dispatch(frame, handlers);
      }
    }

    // flush 尾部残留（部分实现末帧不带空行）
    const tail = buffer.replace(/\r\n/g, "\n").trim();
    if (tail) {
      const frame = parseFrame(tail);
      if (frame) dispatch(frame, handlers);
    }
  } catch {
    handlers.onError("读取数据流时出错，请稍后重试");
  } finally {
    reader.releaseLock();
  }
}

/** 请求章节级 5W1H 摘要；HTTP 非 2xx 时抛出可读错误 */
export async function fetchSummary(
  sessionId: string,
  chapterId: string,
): Promise<FiveW1H> {
  const response = await fetch("/api/summary", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ sessionId, chapterId }),
  });

  const data = (await response.json().catch(() => null)) as
    | (Partial<FiveW1H> & { error?: string })
    | null;

  if (!response.ok || !data) {
    throw new Error(data?.error ?? `摘要请求失败（HTTP ${response.status}）`);
  }

  return {
    who: data.who ?? "",
    what: data.what ?? "",
    when: data.when ?? "",
    where: data.where ?? "",
    why: data.why ?? "",
    how: data.how ?? "",
  };
}
