/**
 * Gemini 服务。
 *
 * - streamArticle：调用 streamGenerateContent?alt=sse，逐块 yield 文本增量。
 * - generateSummary：调用 generateContent（结构化 JSON）返回 5W1H。
 */

import type { Env, FiveW1H } from "../types";
import {
  buildArticleSystemInstruction,
  buildArticlePrompt,
  build5W1HSystemInstruction,
  build5W1HPrompt,
} from "./prompts";

const MODEL = "gemini-2.5-flash-lite";
const BASE = "https://generativelanguage.googleapis.com/v1beta/models";

/** Gemini SSE 分块响应（仅取用到的字段） */
interface GeminiChunk {
  candidates?: Array<{
    content?: { parts?: Array<{ text?: string }> };
    finishReason?: string;
  }>;
}

/** 从一个候选中提取文本增量（可能为空，例如仅含 thoughtSignature） */
function extractText(chunk: GeminiChunk): string {
  const parts = chunk.candidates?.[0]?.content?.parts ?? [];
  return parts.map((p) => p.text ?? "").join("");
}

/**
 * 流式生成文章，逐块 yield 文本增量。
 * 内部按行解析 SSE，遇 finishReason === "STOP" 结束。
 */
export async function* streamArticle(
  env: Env,
  subtitle: string,
  requirements?: string,
  title?: string,
): AsyncGenerator<string> {
  const res = await fetch(`${BASE}/${MODEL}:streamGenerateContent?alt=sse`, {
    method: "POST",
    headers: {
      "x-goog-api-key": env.GEMINI_API_KEY,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      systemInstruction: {
        parts: [{ text: buildArticleSystemInstruction(requirements) }],
      },
      contents: [
        { role: "user", parts: [{ text: buildArticlePrompt(subtitle, title) }] },
      ],
      generationConfig: {
        temperature: 0.8,
        maxOutputTokens: 8192,
      },
    }),
    cf: { cache: "bypass" },
  });

  if (!res.ok || !res.body) {
    throw new Error(`Gemini stream failed: ${res.status}`);
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;

    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? ""; // 保留可能不完整的残行

    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed.startsWith("data:")) continue;

      const payload = trimmed.slice(5).trim();
      if (!payload || payload === "[DONE]") continue;

      let chunk: GeminiChunk;
      try {
        chunk = JSON.parse(payload) as GeminiChunk;
      } catch {
        continue; // 跳过无法解析的片段
      }

      const text = extractText(chunk);
      if (text) yield text;

      if (chunk.candidates?.[0]?.finishReason === "STOP") return;
    }
  }
}

/** 5W1H responseSchema：仅使用 Gemini 支持的 type/properties/required 字段 */
const FIVE_W_ONE_H_SCHEMA = {
  type: "object",
  properties: {
    who: { type: "string" },
    what: { type: "string" },
    when: { type: "string" },
    where: { type: "string" },
    why: { type: "string" },
    how: { type: "string" },
  },
  required: ["who", "what", "when", "where", "why", "how"],
} as const;

interface SummaryArgs {
  chapterTitle: string;
  chapterContent: string;
  chapterList: string[];
  globalContext?: string;
  requirements?: string;
}

/** 非流式生成章节级 5W1H 结构化总结 */
export async function generateSummary(
  env: Env,
  args: SummaryArgs,
): Promise<FiveW1H> {
  const res = await fetch(`${BASE}/${MODEL}:generateContent`, {
    method: "POST",
    headers: {
      "x-goog-api-key": env.GEMINI_API_KEY,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      systemInstruction: {
        parts: [{ text: build5W1HSystemInstruction() }],
      },
      contents: [
        { role: "user", parts: [{ text: build5W1HPrompt(args) }] },
      ],
      generationConfig: {
        temperature: 0.2,
        responseMimeType: "application/json",
        responseSchema: FIVE_W_ONE_H_SCHEMA,
      },
    }),
    cf: { cache: "bypass" },
  });

  if (!res.ok) {
    throw new Error(`Gemini summary failed: ${res.status}`);
  }

  const data = (await res.json()) as GeminiChunk;
  const text = extractText(data);
  return JSON.parse(text) as FiveW1H;
}
