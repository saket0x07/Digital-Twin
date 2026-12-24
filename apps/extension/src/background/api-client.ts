import type {
  ActionLogPayload,
  DraftResult,
  NormalizedSocialItem,
  PlatformId,
} from '@digital-twin/shared';
import { scoreAndDraftMock } from './mock-triage.ts';

export const DEFAULT_API_URL =
  typeof __DT_API_URL__ !== 'undefined' ? __DT_API_URL__ : 'http://localhost:8000';
export const DEFAULT_WEB_URL =
  typeof __DT_WEB_URL__ !== 'undefined' ? __DT_WEB_URL__ : 'http://localhost:3000';

export type LLMProviderMode = 'local' | 'auto' | 'openrouter';

export interface LLMRuntimeStatus {
  defaultProvider: LLMProviderMode;
  localAvailable: boolean;
  localModel: string;
  localLatencyMs: number | null;
  openRouterConfigured: boolean;
}

export interface ExtensionSettings {
  apiBaseUrl: string;
  authToken: string;
  refreshToken?: string;
  llmProvider?: LLMProviderMode;
  openRouterKey?: string;
  minScore: number;
}

export class ApiAuthError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ApiAuthError';
  }
}

export function parseTokenInput(raw: string): { authToken: string; refreshToken?: string } {
  const trimmed = raw.trim();
  if (trimmed.includes('::')) {
    const [access, refresh] = trimmed.split('::', 2);
    return { authToken: access.trim(), refreshToken: refresh?.trim() || undefined };
  }
  return { authToken: trimmed };
}

export async function loginRemote(
  apiBaseUrl: string,
  email: string,
  password: string,
): Promise<{ authToken: string; refreshToken: string }> {
  const base = apiBaseUrl.replace(/\/$/, '');
  const res = await fetch(`${base}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { detail?: string };
    throw new Error(body.detail || `Login failed (${res.status})`);
  }
  const data = (await res.json()) as { accessToken: string; refreshToken: string };
  return { authToken: data.accessToken, refreshToken: data.refreshToken };
}

export async function refreshAuthSession(
  apiBaseUrl: string,
  refreshToken: string,
): Promise<{ authToken: string; refreshToken: string } | null> {
  if (!apiBaseUrl || !refreshToken) return null;
  const base = apiBaseUrl.replace(/\/$/, '');
  const res = await fetch(`${base}/api/auth/refresh`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ refreshToken }),
  }).catch(() => null);
  if (!res?.ok) return null;
  const data = (await res.json()) as { accessToken?: string; refreshToken?: string };
  if (!data.accessToken) return null;
  return { authToken: data.accessToken, refreshToken: data.refreshToken || refreshToken };
}

function buildAuthHeaders(settings: ExtensionSettings): Record<string, string> {
  const provider: LLMProviderMode = settings.llmProvider ?? 'local';
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${settings.authToken}`,
    'x-llm-provider': provider,
  };
  if (provider !== 'local' && settings.openRouterKey?.trim()) {
    headers['x-openrouter-key'] = settings.openRouterKey.trim();
  }
  return headers;
}

export async function fetchLLMConfig(apiBaseUrl: string): Promise<LLMRuntimeStatus | null> {
  if (!apiBaseUrl) return null;
  const base = apiBaseUrl.replace(/\/$/, '');
  const res = await fetch(`${base}/api/config/llm`, {
    signal: AbortSignal.timeout(3_000),
  }).catch(() => null);
  if (!res?.ok) return null;
  return (await res.json().catch(() => null)) as LLMRuntimeStatus | null;
}

export async function processOneWithFallback(
  item: NormalizedSocialItem,
  settings: ExtensionSettings,
  options?: { bypassCache?: boolean; toneHint?: string },
): Promise<DraftResult | null> {
  if (!settings.apiBaseUrl || !settings.authToken) {
    return scoreAndDraftMock([item], settings.minScore)[0] ?? null;
  }
  const base = settings.apiBaseUrl.replace(/\/$/, '');
  const res = await fetch(`${base}/api/agent/process-one`, {
    method: 'POST',
    headers: buildAuthHeaders(settings),
    signal: AbortSignal.timeout((settings.llmProvider ?? 'local') === 'local' ? 90_000 : 45_000),
    body: JSON.stringify({
      item,
      minScore: settings.minScore,
      bypassCache: options?.bypassCache ?? false,
      toneHint: options?.toneHint ?? null,
    }),
  });
  if (res.status === 401) {
    throw new ApiAuthError('API 401: Invalid or expired token');
  }
  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    throw new Error(`API ${res.status}: ${detail.slice(0, 140) || 'process-one failed'}`);
  }
  const data = (await res.json()) as { draft?: DraftResult | null };
  return data.draft ?? null;
}

export async function streamOneWithFallback(
  item: NormalizedSocialItem,
  settings: ExtensionSettings,
  onDelta: (delta: string) => void,
  options?: { bypassCache?: boolean; toneHint?: string },
): Promise<DraftResult | null> {
  if (!settings.apiBaseUrl || !settings.authToken) {
    const draft = scoreAndDraftMock([item], settings.minScore)[0] ?? null;
    if (draft?.draftText) onDelta(draft.draftText);
    return draft;
  }
  const base = settings.apiBaseUrl.replace(/\/$/, '');
  const res = await fetch(`${base}/api/agent/process-one-stream`, {
    method: 'POST',
    headers: {
      ...buildAuthHeaders(settings),
      Accept: 'text/event-stream',
    },
    signal: AbortSignal.timeout((settings.llmProvider ?? 'local') === 'local' ? 90_000 : 45_000),
    body: JSON.stringify({
      item,
      minScore: settings.minScore,
      bypassCache: options?.bypassCache ?? false,
      toneHint: options?.toneHint ?? null,
    }),
  });
  if (res.status === 401) {
    throw new ApiAuthError('API 401: Invalid or expired token');
  }
  if (res.status === 404) {
    return processOneWithFallback(item, settings, options);
  }
  if (!res.ok || !res.body) {
    const detail = await res.text().catch(() => '');
    throw new Error(`API ${res.status}: ${detail.slice(0, 140) || 'process-one-stream failed'}`);
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let finalDraft: DraftResult | null = null;
  let streamError: string | null = null;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let sepIdx = buffer.indexOf('\n\n');
    while (sepIdx !== -1) {
      const frame = buffer.slice(0, sepIdx);
      buffer = buffer.slice(sepIdx + 2);
      sepIdx = buffer.indexOf('\n\n');

      let eventName = 'message';
      let dataLine = '';
      for (const line of frame.split('\n')) {
        if (line.startsWith('event:')) eventName = line.slice(6).trim();
        else if (line.startsWith('data:')) dataLine += line.slice(5).trim();
      }
      if (!dataLine) continue;
      let parsed: Record<string, unknown> = {};
      try {
        parsed = JSON.parse(dataLine) as Record<string, unknown>;
      } catch {
        continue;
      }
      if (eventName === 'token' && typeof parsed.delta === 'string') {
        onDelta(parsed.delta);
      } else if (eventName === 'done') {
        finalDraft = (parsed.draft as DraftResult | null) ?? null;
      } else if (eventName === 'skip') {
        return null;
      } else if (eventName === 'error') {
        streamError = typeof parsed.detail === 'string' ? parsed.detail : 'Streaming failed';
      }
    }
  }

  if (streamError) {
    throw new Error(streamError);
  }
  return finalDraft;
}

export async function processBatchWithFallback(
  items: readonly NormalizedSocialItem[],
  settings: ExtensionSettings,
): Promise<DraftResult[]> {
  if (!settings.apiBaseUrl || !settings.authToken) {
    return scoreAndDraftMock(items, settings.minScore);
  }
  const base = settings.apiBaseUrl.replace(/\/$/, '');
  const res = await fetch(`${base}/api/agent/process-batch`, {
    method: 'POST',
    headers: buildAuthHeaders(settings),
    body: JSON.stringify({ items, minScore: settings.minScore }),
  });
  if (res.status === 401) {
    throw new ApiAuthError('API 401: Invalid or expired token');
  }
  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    throw new Error(`API ${res.status}: ${detail.slice(0, 140) || 'process-batch failed'}`);
  }
  const data = (await res.json()) as { drafts?: DraftResult[] };
  return data.drafts ?? [];
}

export async function logActionRemote(
  payload: ActionLogPayload,
  settings: ExtensionSettings,
): Promise<void> {
  if (!settings.apiBaseUrl || !settings.authToken) return;
  const base = settings.apiBaseUrl.replace(/\/$/, '');
  await fetch(`${base}/api/agent/log-action`, {
    method: 'POST',
    headers: buildAuthHeaders(settings),
    body: JSON.stringify(payload),
  }).catch(() => {});
}

export async function fetchSelectorOverrides(
  apiBaseUrl: string,
): Promise<Partial<Record<PlatformId, Record<string, string>>>> {
  if (!apiBaseUrl) return {};
  const base = apiBaseUrl.replace(/\/$/, '');
  const res = await fetch(`${base}/api/config/selectors`);
  if (!res.ok) return {};
  const data = (await res.json()) as Record<string, { selectors?: Record<string, string> }>;
  const out: Partial<Record<PlatformId, Record<string, string>>> = {};
  if (data.x?.selectors) out.x = data.x.selectors;
  if (data.linkedin?.selectors) out.linkedin = data.linkedin.selectors;
  return out;
}
