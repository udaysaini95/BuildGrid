import type { EvalStreamEvent } from "@buildgrid/shared";
import { API_URL } from "./api";

export async function streamEvaluationRun(
  runId: string,
  getToken: () => string | null,
  refreshToken: () => Promise<string | null>,
  onEvent: (event: EvalStreamEvent) => void,
  signal?: AbortSignal
): Promise<void> {
  const connect = async (token: string | null) =>
    fetch(`${API_URL}/api/evaluation-runs/${runId}/stream`, {
      method: "GET",
      credentials: "include",
      headers: token ? { Authorization: `Bearer ${token}` } : {},
      signal,
    });

  let res = await connect(getToken());
  if (res.status === 401) {
    const fresh = await refreshToken();
    if (fresh) {
      res = await connect(fresh);
    }
  }

  if (!res.ok || !res.body) {
    throw new Error(`Failed to stream evaluation status (${res.status})`);
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop() ?? "";

    for (const line of lines) {
      if (!line.startsWith("data: ")) continue;
      const rawJson = line.slice("data: ".length).trim();
      if (!rawJson) continue;
      try {
        const event = JSON.parse(rawJson) as EvalStreamEvent;
        onEvent(event);
      } catch {
        // Ignore malformed SSE event line
      }
    }
  }
}
