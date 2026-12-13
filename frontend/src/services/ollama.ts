/**
 * Zero-Cloud Ollama Client für den Modus „Lokal (Geheim)“.
 * Kommuniziert AUSSCHLIESSLICH direkt zwischen Browser und lokaler PC-GPU (http://localhost:11434).
 * Sendet niemals Anfragen an das Hetzner-Backend oder die Gemini API.
 */

const OLLAMA_BASE = "http://localhost:11434";

export const DEFAULT_OLLAMA_MODELS = ["llama3.1:8b", "qwen2.5:7b"];

export interface OllamaAvailability {
  available: boolean;
  models: string[];
}

export async function checkOllamaAvailable(timeoutMs = 2000): Promise<OllamaAvailability> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetch(`${OLLAMA_BASE}/api/tags`, {
      method: "GET",
      signal: controller.signal,
    });
    if (!res.ok) {
      return { available: false, models: [] };
    }
    const data = await res.json();
    const rawModels: Array<{ name?: string }> = Array.isArray(data?.models)
      ? data.models
      : [];
    const names = rawModels
      .map((m) => String(m?.name || "").trim())
      .filter(Boolean);
    return {
      available: true,
      models: names.length > 0 ? names : DEFAULT_OLLAMA_MODELS,
    };
  } catch {
    return { available: false, models: [] };
  } finally {
    window.clearTimeout(timer);
  }
}

export async function streamOllamaChat(
  model: string,
  messages: Array<{ role: "user" | "assistant" | "system"; content: string }>,
  onDelta: (delta: string) => void,
  signal?: AbortSignal
): Promise<string> {
  const res = await fetch(`${OLLAMA_BASE}/api/chat`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      model,
      messages,
      stream: true,
    }),
    signal,
  });

  if (!res.ok) {
    throw new Error(`Lokales Ollama antwortete mit HTTP ${res.status}.`);
  }
  if (!res.body) {
    throw new Error("Streaming wird vom Browser nicht unterstützt.");
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder("utf-8");
  let buffer = "";
  let fullText = "";

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    const lines = buffer.split("\n");
    buffer = lines.pop() || "";

    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      try {
        const parsed = JSON.parse(trimmed);
        const chunk = parsed?.message?.content;
        if (typeof chunk === "string" && chunk.length > 0) {
          fullText += chunk;
          onDelta(chunk);
        }
      } catch {
        // ignore partial json
      }
    }
  }

  return fullText;
}
