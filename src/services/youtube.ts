/**
 * YouTube 字幕服务。
 *
 * 抓取策略为 best-effort 三级回退，全程不重试、快速失败：
 *   1. InnerTube player API（主路径）
 *   2. watch 页 HTML 解析 ytInitialPlayerResponse（兜底）
 *   3. 硬编码字幕（最终兜底，保证 demo 稳定）
 */

import type { SubtitleResult } from "../types";
import { getFallbackSubtitle, DEFAULT_FALLBACK_SUBTITLE } from "../data/fallbackSubtitles";

const VIDEO_ID_RE =
  /(?:youtube\.com\/(?:watch\?v=|embed\/|shorts\/)|youtu\.be\/)([a-zA-Z0-9_-]{11})/;
const ID_RE = /^[a-zA-Z0-9_-]{11}$/;

const BROWSER_HEADERS = {
  "User-Agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  "Accept-Language": "en-US,en;q=0.9",
  Referer: "https://www.youtube.com/",
};

/** 单个外发请求的超时上限（ms），超时即中止以快速回退 */
const FETCH_TIMEOUT_MS = 6000;

/** 带超时的 fetch：超时触发 AbortError，由上层 try/catch 捕获后降级 */
async function fetchWithTimeout(
  input: string,
  init: RequestInit = {},
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    return await fetch(input, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

/** 解析 YouTube 链接得到 11 位 videoId，失败返回 null */
export function parseVideoId(url: string): string | null {
  const match = url.match(VIDEO_ID_RE);
  if (match && ID_RE.test(match[1])) return match[1];

  try {
    const v = new URL(url).searchParams.get("v");
    if (v && ID_RE.test(v)) return v;
  } catch {
    // 非法 URL，忽略
  }
  return null;
}

/** InnerTube player renderer 字幕轨道结构（仅取用到的字段） */
interface CaptionTrack {
  baseUrl: string;
}
interface PlayerResponse {
  captions?: {
    playerCaptionsTracklistRenderer?: {
      captionTracks?: CaptionTrack[];
    };
  };
  videoDetails?: { title?: string };
}

/** json3 字幕格式（仅取用到的字段） */
interface Json3 {
  events?: Array<{ segs?: Array<{ utf8?: string }> }>;
}

/** 将 json3 事件解析为纯文本：过滤空事件、连续去重、拼接 */
function parseJson3(data: Json3): string {
  const lines: string[] = [];
  for (const event of data.events ?? []) {
    if (!event.segs) continue;
    const line = event.segs
      .map((s) => s.utf8 ?? "")
      .join("")
      .replace(/\s+/g, " ")
      .trim();
    if (!line) continue;
    if (lines[lines.length - 1] === line) continue; // 连续去重
    lines.push(line);
  }
  return lines.join(" ").trim();
}

/** 从 player response 抓取首条字幕轨道并解析为文本 */
async function fetchTrackText(player: PlayerResponse): Promise<string | null> {
  const track =
    player.captions?.playerCaptionsTracklistRenderer?.captionTracks?.[0];
  if (!track?.baseUrl) return null;

  const url = track.baseUrl + "&fmt=json3";
  const res = await fetchWithTimeout(url, {
    headers: BROWSER_HEADERS,
    cf: { cache: "bypass" },
  });
  if (!res.ok) return null;

  const text = parseJson3((await res.json()) as Json3);
  return text || null;
}

/** 主路径：InnerTube player API */
async function viaInnerTube(videoId: string): Promise<SubtitleResult | null> {
  const res = await fetchWithTimeout(
    "https://www.youtube.com/youtubei/v1/player?prettyPrint=false",
    {
      method: "POST",
      headers: { ...BROWSER_HEADERS, "Content-Type": "application/json" },
      body: JSON.stringify({
        context: {
          client: { clientName: "WEB", clientVersion: "2.20260101.00.00" },
        },
        videoId,
      }),
      cf: { cache: "bypass" },
    },
  );
  if (!res.ok) return null;

  const player = (await res.json()) as PlayerResponse;
  const text = await fetchTrackText(player);
  if (!text) return null;

  return { text, source: "youtube", title: player.videoDetails?.title };
}

/** 兜底路径：解析 watch 页 HTML 中的 ytInitialPlayerResponse */
async function viaHtml(videoId: string): Promise<SubtitleResult | null> {
  const res = await fetchWithTimeout(`https://www.youtube.com/watch?v=${videoId}`, {
    headers: BROWSER_HEADERS,
    cf: { cache: "bypass" },
  });
  if (!res.ok) return null;

  const html = await res.text();
  const match = html.match(/ytInitialPlayerResponse\s*=\s*(\{.+?\})\s*;\s*(?:var|<\/script>)/s);
  if (!match) return null;

  const player = JSON.parse(match[1]) as PlayerResponse;
  const text = await fetchTrackText(player);
  if (!text) return null;

  return { text, source: "youtube", title: player.videoDetails?.title };
}

/** 三级回退抓取字幕，永远返回可用结果 */
export async function fetchSubtitle(videoId: string): Promise<SubtitleResult> {
  try {
    const inner = await viaInnerTube(videoId);
    if (inner) return inner;
  } catch {
    // 快速回退，不重试
  }

  try {
    const html = await viaHtml(videoId);
    if (html) return html;
  } catch {
    // 快速回退，不重试
  }

  const fallback = getFallbackSubtitle(videoId);
  if (fallback) {
    return { text: fallback.text, source: "fallback", title: fallback.title };
  }
  return { text: DEFAULT_FALLBACK_SUBTITLE, source: "fallback" };
}
