import type {
  AppSettings,
  BackupFileInfo,
  BackupStatus,
  CalendarConflictItem,
  CalendarEventInput,
  CalendarOccurrence,
  CloudChatDetail,
  CloudChatSummary,
  GeminiModelInfo,
  SettingsUpdatePayload,
  StorageMode,
  SystemStatus,
} from "../types";

export class ApiError extends Error {
  status: number;
  code: string;
  conflicts?: CalendarConflictItem[];

  constructor(
    message: string,
    status = 500,
    code = "API_ERROR",
    conflicts?: CalendarConflictItem[]
  ) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.conflicts = conflicts;
  }
}

async function parseErrorResponse(res: Response): Promise<ApiError> {
  try {
    const data = await res.json();
    const detail = data?.detail;
    if (typeof detail === "string") {
      return new ApiError(detail, res.status);
    }
    if (detail && typeof detail === "object") {
      return new ApiError(
        detail.message || "Anfrage fehlgeschlagen.",
        res.status,
        detail.code || "API_ERROR",
        Array.isArray(detail.conflicts) ? detail.conflicts : undefined
      );
    }
    if (Array.isArray(detail) && detail.length > 0) {
      return new ApiError(detail[0]?.msg || "Ungültige Eingabedaten.", res.status, "VALIDATION_ERROR");
    }
  } catch {
    // Fallback wenn Antwort kein JSON ist
  }
  return new ApiError(`Serverfehler (HTTP ${res.status})`, res.status);
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, {
      ...init,
      headers: {
        "Content-Type": "application/json",
        ...(init?.headers || {}),
      },
    });
  } catch {
    throw new ApiError(
      "Backend ist nicht erreichbar. Bitte prüfe, ob der Docker-Container läuft.",
      0,
      "NETWORK_ERROR"
    );
  }

  if (!res.ok) {
    throw await parseErrorResponse(res);
  }
  return (await res.json()) as T;
}

export interface StreamCallbacks {
  onSession?: (chatId: string, chatTitle: string) => void;
  onDelta: (textDelta: string) => void;
  onDone: (meta: {
    chat_id?: string | null;
    chat_title?: string | null;
    input_tokens: number;
    output_tokens: number;
    total_tokens: number;
    estimated_cost_eur: number;
  }) => void;
}

export const api = {
  // System & Sync
  getStatus: async (): Promise<{ status: SystemStatus; latencyMs: number }> => {
    const t0 = performance.now();
    const status = await requestJson<SystemStatus>("/api/status");
    const latencyMs = Math.max(1, Math.round(performance.now() - t0));
    return { status, latencyMs };
  },

  triggerSync: (): Promise<SystemStatus> =>
    requestJson<SystemStatus>("/api/sync/trigger", { method: "POST" }),

  // Settings
  getSettings: (): Promise<AppSettings> => requestJson<AppSettings>("/api/settings"),

  updateSettings: (payload: SettingsUpdatePayload): Promise<AppSettings> =>
    requestJson<AppSettings>("/api/settings", {
      method: "PUT",
      body: JSON.stringify(payload),
    }),

  testGeminiKey: (
    apiKey?: string
  ): Promise<{ ok: boolean; model: string; reply: string; tokens_used: number }> =>
    requestJson("/api/settings/test-gemini", {
      method: "POST",
      body: JSON.stringify({ api_key: apiKey || null }),
    }),

  // Chat
  getGeminiModels: async (): Promise<GeminiModelInfo[]> => {
    const res = await requestJson<{ models: GeminiModelInfo[] }>("/api/chat/models");
    return res.models;
  },

  listCloudChats: (): Promise<CloudChatSummary[]> =>
    requestJson<CloudChatSummary[]>("/api/chat/sessions"),

  createCloudChat: (model: string, title = "Neuer Chat"): Promise<CloudChatDetail> =>
    requestJson<CloudChatDetail>("/api/chat/sessions", {
      method: "POST",
      body: JSON.stringify({ title, model }),
    }),

  getCloudChat: (chatId: string): Promise<CloudChatDetail> =>
    requestJson<CloudChatDetail>(`/api/chat/sessions/${encodeURIComponent(chatId)}`),

  deleteCloudChat: (chatId: string): Promise<{ deleted: boolean }> =>
    requestJson<{ deleted: boolean }>(`/api/chat/sessions/${encodeURIComponent(chatId)}`, {
      method: "DELETE",
    }),

  streamChatMessage: async (
    params: {
      message: string;
      model: string;
      storage_mode: StorageMode;
      chat_id?: string | null;
      history?: Array<{ role: "user" | "model"; content: string }>;
    },
    callbacks: StreamCallbacks,
    signal?: AbortSignal
  ): Promise<void> => {
    let res: Response;
    try {
      res = await fetch("/api/chat/stream", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          message: params.message,
          model: params.model,
          storage_mode: params.storage_mode,
          chat_id: params.chat_id || null,
          history: params.history || [],
        }),
        signal,
      });
    } catch (err) {
      if ((err as Error)?.name === "AbortError") {
        return;
      }
      throw new ApiError(
        "Verbindung zum Backend unterbrochen.",
        0,
        "NETWORK_ERROR"
      );
    }

    if (!res.ok) {
      throw await parseErrorResponse(res);
    }

    if (!res.body) {
      throw new ApiError("Streaming wird vom Browser nicht unterstützt.", 500);
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder("utf-8");
    let buffer = "";

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      const events = buffer.split("\n\n");
      buffer = events.pop() || "";

      for (const rawEvent of events) {
        const lines = rawEvent.split("\n");
        for (const line of lines) {
          if (!line.startsWith("data: ")) continue;
          const jsonStr = line.slice(6).trim();
          if (!jsonStr) continue;

          const parsed = JSON.parse(jsonStr);
          if (parsed.type === "session" && callbacks.onSession) {
            callbacks.onSession(parsed.chat_id, parsed.chat_title);
          } else if (parsed.type === "delta") {
            callbacks.onDelta(parsed.text || "");
          } else if (parsed.type === "error") {
            throw new ApiError(
              parsed.message || "Fehler bei der Gemini-Anfrage.",
              parsed.status_code || 500,
              parsed.code || "GEMINI_ERROR"
            );
          } else if (parsed.type === "done") {
            callbacks.onDone(parsed);
          }
        }
      }
    }
  },

  // Calendar
  listCalendarEvents: (start: string, end: string): Promise<CalendarOccurrence[]> =>
    requestJson<CalendarOccurrence[]>(
      `/api/calendar/events?start=${encodeURIComponent(start)}&end=${encodeURIComponent(end)}`
    ),

  checkCalendarConflicts: (params: {
    date: string;
    start_time: string;
    end_time: string;
    exclude_event_id?: string | null;
  }): Promise<{ has_conflicts: boolean; conflicts: CalendarConflictItem[] }> =>
    requestJson("/api/calendar/check-conflicts", {
      method: "POST",
      body: JSON.stringify(params),
    }),

  createCalendarEvent: (payload: CalendarEventInput): Promise<CalendarOccurrence> =>
    requestJson<CalendarOccurrence>("/api/calendar/events", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  updateCalendarEvent: (
    eventId: string,
    payload: Partial<CalendarEventInput>
  ): Promise<CalendarOccurrence> =>
    requestJson<CalendarOccurrence>(`/api/calendar/events/${encodeURIComponent(eventId)}`, {
      method: "PUT",
      body: JSON.stringify(payload),
    }),

  toggleCalendarEventComplete: (eventId: string): Promise<CalendarOccurrence> =>
    requestJson<CalendarOccurrence>(
      `/api/calendar/events/${encodeURIComponent(eventId)}/toggle-complete`,
      { method: "PATCH" }
    ),

  deleteCalendarEvent: (eventId: string): Promise<{ deleted: boolean }> =>
    requestJson<{ deleted: boolean }>(`/api/calendar/events/${encodeURIComponent(eventId)}`, {
      method: "DELETE",
    }),

  // Backup
  getBackupStatus: (): Promise<BackupStatus> =>
    requestJson<BackupStatus>("/api/backup/status"),

  createManualBackup: (): Promise<BackupFileInfo> =>
    requestJson<BackupFileInfo>("/api/backup/create", { method: "POST" }),

  getBackupDownloadUrl: (filename?: string): string =>
    filename
      ? `/api/backup/download?filename=${encodeURIComponent(filename)}`
      : "/api/backup/download",
};
