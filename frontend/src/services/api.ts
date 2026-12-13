import type {
  AppSettings,
  BackupFileInfo,
  BackupStatus,
  CalendarConflictItem,
  CalendarEventInput,
  CalendarOccurrence,
  ChatAttachmentPayload,
  CloudChatDetail,
  CloudChatSummary,
  DailyBriefing,
  DailyQuizStats,
  DriveStatus,
  DriveSyncReport,
  EmailDraftItem,
  EmailNotificationItem,
  ExamSubmission,
  FormulaItem,
  FormulaVariable,
  GeminiModelInfo,
  KnowledgeGraphEdge,
  KnowledgeGraphNode,
  LectureSession,
  MemoryCategory,
  MemoryFact,
  MemoryFactCategory,
  MemoryImportResponse,
  MemoryItem,
  QuizCard,
  SettingsUpdatePayload,
  StorageMode,
  StudyCourse,
  StudyExam,
  SystemStatus,
  VoiceAudioTurnResponse,
  VoiceTurnResponse,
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
      return new ApiError(
        detail[0]?.msg || "Ungültige Eingabedaten.",
        res.status,
        "VALIDATION_ERROR"
      );
    }
  } catch {
    // ignore non-json
  }
  return new ApiError(`Serverfehler (HTTP ${res.status})`, res.status);
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const isFormData = typeof FormData !== "undefined" && init?.body instanceof FormData;
  let res: Response;
  try {
    res = await fetch(url, {
      ...init,
      headers: isFormData
        ? { ...(init?.headers || {}) }
        : {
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
  onCalendarUpdated?: () => void;
  onDone: (meta: {
    chat_id?: string | null;
    chat_title?: string | null;
    input_tokens: number;
    output_tokens: number;
    total_tokens: number;
    estimated_cost_eur: number;
    calendar_updated?: boolean;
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

  // Google Drive Sync
  getDriveStatus: (): Promise<DriveStatus> =>
    requestJson<DriveStatus>("/api/drive/status"),

  saveDriveBrowserSession: (params: {
    access_token: string;
    expires_in: number;
    user_email?: string;
  }): Promise<DriveStatus> =>
    requestJson<DriveStatus>("/api/drive/session", {
      method: "POST",
      body: JSON.stringify(params),
    }),

  getDriveOAuthUrl: (redirectUri: string): Promise<{ url: string }> =>
    requestJson<{ url: string }>(
      `/api/drive/oauth/url?redirect_uri=${encodeURIComponent(redirectUri)}`
    ),

  exchangeDriveOAuthCode: (code: string, redirectUri: string): Promise<DriveStatus> =>
    requestJson<DriveStatus>("/api/drive/oauth/exchange", {
      method: "POST",
      body: JSON.stringify({ code, redirect_uri: redirectUri }),
    }),

  disconnectDrive: (): Promise<DriveStatus> =>
    requestJson<DriveStatus>("/api/drive/disconnect", { method: "POST" }),

  syncGoogleDriveNow: (): Promise<DriveSyncReport> =>
    requestJson<DriveSyncReport>("/api/drive/sync", { method: "POST" }),

  // Atlas Gmail-Konto & Live-Posteingang
  testGmailConnection: (params?: {
    gmail_address?: string;
    app_password?: string;
  }): Promise<{
    ok: boolean;
    email: string;
    unseen_count: number;
    pw_length?: number;
    pw_is_ascii?: boolean;
    message: string;
  }> =>
    requestJson("/api/email/test", {
      method: "POST",
      body: JSON.stringify(params || {}),
    }),

  listEmailDrafts: (status = "pending_approval"): Promise<EmailDraftItem[]> =>
    requestJson<EmailDraftItem[]>(`/api/email/drafts?status=${encodeURIComponent(status)}`),

  approveEmailDraft: (
    draftId: string,
    payload?: { to_address?: string; subject?: string; body?: string }
  ): Promise<{ ok: boolean; draft_id: string; status: string; to?: string; subject?: string }> =>
    requestJson(`/api/email/drafts/${encodeURIComponent(draftId)}/approve`, {
      method: "POST",
      body: JSON.stringify(payload || {}),
    }),

  rejectEmailDraft: (draftId: string): Promise<{ ok: boolean; draft_id: string; status: string }> =>
    requestJson(`/api/email/drafts/${encodeURIComponent(draftId)}/reject`, {
      method: "POST",
    }),

  getUnreadEmails: (includeRecent = false): Promise<EmailNotificationItem[]> =>
    requestJson<EmailNotificationItem[]>(
      `/api/email/unread?include_recent=${includeRecent}`
    ),

  pollEmailsNow: (): Promise<EmailNotificationItem[]> =>
    requestJson<EmailNotificationItem[]>("/api/email/poll", { method: "POST" }),

  sendEmailReply: (payload: {
    to: string;
    subject: string;
    body: string;
  }): Promise<{ ok: boolean; to: string; subject: string }> =>
    requestJson("/api/email/reply", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  markEmailUiNotified: (emailId: string): Promise<EmailNotificationItem> =>
    requestJson<EmailNotificationItem>(
      `/api/email/${encodeURIComponent(emailId)}/mark-ui-notified`,
      { method: "POST" }
    ),

  markEmailVoiceAnnounced: (emailId: string): Promise<EmailNotificationItem> =>
    requestJson<EmailNotificationItem>(
      `/api/email/${encodeURIComponent(emailId)}/mark-voice-announced`,
      { method: "POST" }
    ),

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
      attachments?: ChatAttachmentPayload[];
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
          attachments: params.attachments || [],
        }),
        signal,
      });
    } catch (err) {
      if ((err as Error)?.name === "AbortError") {
        return;
      }
      throw new ApiError("Verbindung zum Backend unterbrochen.", 0, "NETWORK_ERROR");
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
        for (const line of rawEvent.split("\n")) {
          if (!line.startsWith("data: ")) continue;
          const jsonStr = line.slice(6).trim();
          if (!jsonStr) continue;

          const parsed = JSON.parse(jsonStr);
          if (parsed.type === "session" && callbacks.onSession) {
            callbacks.onSession(parsed.chat_id, parsed.chat_title);
          } else if (parsed.type === "delta") {
            callbacks.onDelta(parsed.text || "");
          } else if (parsed.type === "calendar_updated") {
            callbacks.onCalendarUpdated?.();
          } else if (parsed.type === "email_draft_created") {
            window.dispatchEvent(new CustomEvent("atlas:email-draft-created"));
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

  getDueCalendarReminders: (): Promise<CalendarOccurrence[]> =>
    requestJson<CalendarOccurrence[]>("/api/calendar/reminders/due"),

  markCalendarEventNotified: (eventId: string): Promise<CalendarOccurrence> =>
    requestJson<CalendarOccurrence>(
      `/api/calendar/events/${encodeURIComponent(eventId)}/mark-notified`,
      { method: "POST" }
    ),

  // Backup
  getBackupStatus: (): Promise<BackupStatus> =>
    requestJson<BackupStatus>("/api/backup/status"),

  createManualBackup: (): Promise<BackupFileInfo> =>
    requestJson<BackupFileInfo>("/api/backup/create", { method: "POST" }),

  getBackupDownloadUrl: (filename?: string): string =>
    filename
      ? `/api/backup/download?filename=${encodeURIComponent(filename)}`
      : "/api/backup/download",

  // Studium: Kurse & Vorlesungen
  listCourses: (): Promise<StudyCourse[]> =>
    requestJson<StudyCourse[]>("/api/study/courses"),

  createCourse: (payload: {
    name: string;
    short_code?: string;
    semester?: string;
    color?: string;
  }): Promise<StudyCourse> =>
    requestJson<StudyCourse>("/api/study/courses", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  updateCourse: (
    courseId: string,
    payload: Partial<{
      name: string;
      short_code: string;
      semester: string;
      status_quo_page: number;
      master_summary: string;
    }>
  ): Promise<StudyCourse> =>
    requestJson<StudyCourse>(`/api/study/courses/${encodeURIComponent(courseId)}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),

  deleteCourse: (courseId: string): Promise<{ deleted: boolean }> =>
    requestJson<{ deleted: boolean }>(`/api/study/courses/${encodeURIComponent(courseId)}`, {
      method: "DELETE",
    }),

  uploadCourseScript: (courseId: string, file: File): Promise<StudyCourse> => {
    const fd = new FormData();
    fd.append("file", file);
    return requestJson<StudyCourse>(
      `/api/study/courses/${encodeURIComponent(courseId)}/upload-script`,
      { method: "POST", body: fd }
    );
  },

  listCourseSessions: (courseId: string): Promise<LectureSession[]> =>
    requestJson<LectureSession[]>(
      `/api/study/courses/${encodeURIComponent(courseId)}/sessions`
    ),

  createCourseSession: (
    courseId: string,
    params: {
      title: string;
      session_date?: string;
      transcript?: string;
      notes?: string;
      audio_file?: File | Blob | null;
      audio_filename?: string;
      pdf_file?: File | null;
    }
  ): Promise<LectureSession> => {
    const fd = new FormData();
    fd.append("title", params.title);
    if (params.session_date) fd.append("session_date", params.session_date);
    if (params.transcript) fd.append("transcript", params.transcript);
    if (params.notes) fd.append("notes", params.notes);
    fd.append("auto_analyze", "true");
    if (params.audio_file) {
      fd.append(
        "audio_file",
        params.audio_file,
        params.audio_filename || "vorlesung_aufnahme.webm"
      );
    }
    if (params.pdf_file) {
      fd.append("pdf_file", params.pdf_file);
    }
    return requestJson<LectureSession>(
      `/api/study/courses/${encodeURIComponent(courseId)}/sessions`,
      { method: "POST", body: fd }
    );
  },

  reanalyzeSession: (sessionId: string): Promise<LectureSession> =>
    requestJson<LectureSession>(
      `/api/study/sessions/${encodeURIComponent(sessionId)}/reanalyze`,
      { method: "POST" }
    ),

  deleteSession: (sessionId: string): Promise<{ deleted: boolean }> =>
    requestJson<{ deleted: boolean }>(
      `/api/study/sessions/${encodeURIComponent(sessionId)}`,
      { method: "DELETE" }
    ),

  // Studium: Klausuren & S-Pen Lösungen
  listExams: (): Promise<StudyExam[]> =>
    requestJson<StudyExam[]>("/api/study/exams"),

  createExam: (payload: {
    course_id?: string | null;
    subject: string;
    exam_date: string;
    exam_time?: string;
    room?: string;
    target_grade?: string;
    topics?: string;
    add_to_calendar?: boolean;
  }): Promise<StudyExam> =>
    requestJson<StudyExam>("/api/study/exams", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  deleteExam: (examId: string): Promise<{ deleted: boolean }> =>
    requestJson<{ deleted: boolean }>(`/api/study/exams/${encodeURIComponent(examId)}`, {
      method: "DELETE",
    }),

  generateExamStudyPlan: (examId: string): Promise<StudyExam> =>
    requestJson<StudyExam>(
      `/api/study/exams/${encodeURIComponent(examId)}/generate-plan`,
      { method: "POST" }
    ),

  generateMockExam: (
    examId: string,
    scope: "status_quo" | "full_script" = "full_script",
    difficulty: "standard" | "challenging" = "standard"
  ): Promise<StudyExam> =>
    requestJson<StudyExam>(
      `/api/study/exams/${encodeURIComponent(examId)}/generate-mock-exam`,
      {
        method: "POST",
        body: JSON.stringify({ scope, difficulty }),
      }
    ),

  listSubmissions: (examId?: string): Promise<ExamSubmission[]> =>
    requestJson<ExamSubmission[]>(
      examId
        ? `/api/study/submissions?exam_id=${encodeURIComponent(examId)}`
        : "/api/study/submissions"
    ),

  uploadHandwrittenSubmission: (params: {
    title: string;
    file: File;
    exam_id?: string;
    course_id?: string;
    task_context?: string;
  }): Promise<ExamSubmission> => {
    const fd = new FormData();
    fd.append("title", params.title);
    fd.append("file", params.file);
    if (params.exam_id) fd.append("exam_id", params.exam_id);
    if (params.course_id) fd.append("course_id", params.course_id);
    if (params.task_context) fd.append("task_context", params.task_context);
    return requestJson<ExamSubmission>("/api/study/submissions", {
      method: "POST",
      body: fd,
    });
  },

  deleteSubmission: (submissionId: string): Promise<{ deleted: boolean }> =>
    requestJson<{ deleted: boolean }>(
      `/api/study/submissions/${encodeURIComponent(submissionId)}`,
      { method: "DELETE" }
    ),

  // Studium: Formelsammlung & Quiz-Coach
  listFormulas: (courseId?: string): Promise<FormulaItem[]> =>
    requestJson<FormulaItem[]>(
      courseId
        ? `/api/study/formulas?course_id=${encodeURIComponent(courseId)}`
        : "/api/study/formulas"
    ),

  extractCourseFormulas: (courseId: string): Promise<FormulaItem[]> =>
    requestJson<FormulaItem[]>(
      `/api/study/courses/${encodeURIComponent(courseId)}/extract-formulas`,
      { method: "POST" }
    ),

  createManualFormula: (payload: {
    course_id: string;
    title: string;
    latex: string;
    variables?: FormulaVariable[];
    category?: string;
    exam_tip?: string;
    source_page?: string;
  }): Promise<FormulaItem> =>
    requestJson<FormulaItem>("/api/study/formulas", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  deleteFormula: (formulaId: string): Promise<{ deleted: boolean }> =>
    requestJson<{ deleted: boolean }>(
      `/api/study/formulas/${encodeURIComponent(formulaId)}`,
      { method: "DELETE" }
    ),

  getDailyQuiz: (courseId?: string): Promise<DailyQuizStats> =>
    requestJson<DailyQuizStats>(
      courseId
        ? `/api/study/quiz/daily?course_id=${encodeURIComponent(courseId)}`
        : "/api/study/quiz/daily"
    ),

  generateQuizCards: (courseId: string, count = 6): Promise<QuizCard[]> =>
    requestJson<QuizCard[]>("/api/study/quiz/generate", {
      method: "POST",
      body: JSON.stringify({ course_id: courseId, count }),
    }),

  evaluateQuizAnswer: (
    cardId: string,
    userAnswer: string
  ): Promise<{ feedback: string; suggested_quality: number }> =>
    requestJson(`/api/study/quiz/${encodeURIComponent(cardId)}/evaluate`, {
      method: "POST",
      body: JSON.stringify({ user_answer: userAnswer }),
    }),

  submitQuizReview: (cardId: string, quality: number): Promise<QuizCard> =>
    requestJson<QuizCard>(`/api/study/quiz/${encodeURIComponent(cardId)}/review`, {
      method: "POST",
      body: JSON.stringify({ quality }),
    }),

  // KI-Tages-Briefing
  getTodayBriefing: (autoGenerate = true): Promise<DailyBriefing> =>
    requestJson<DailyBriefing>(`/api/briefing/today?auto_generate=${autoGenerate}`),

  regenerateBriefing: (): Promise<DailyBriefing> =>
    requestJson<DailyBriefing>("/api/briefing/generate", { method: "POST" }),

  // Gedächtnis (Phase 3 memories Tabelle + Gemini-Import)
  listMemories: (params?: {
    category?: string;
    source?: string;
    q?: string;
  }): Promise<MemoryFact[]> => {
    const qs = new URLSearchParams();
    if (params?.category && params.category !== "all") qs.set("category", params.category);
    if (params?.source) qs.set("source", params.source);
    if (params?.q) qs.set("q", params.q);
    const s = qs.toString();
    return requestJson<MemoryFact[]>(`/api/memory/memories${s ? `?${s}` : ""}`);
  },

  createMemory: (payload: {
    category: MemoryFactCategory;
    content: string;
  }): Promise<MemoryFact> =>
    requestJson<MemoryFact>("/api/memory/memories", {
      method: "POST",
      body: JSON.stringify({ ...payload, source: "manual" }),
    }),

  updateMemory: (
    memoryId: string,
    payload: { category?: MemoryFactCategory; content?: string }
  ): Promise<MemoryFact> =>
    requestJson<MemoryFact>(`/api/memory/memories/${encodeURIComponent(memoryId)}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),

  deleteMemory: (memoryId: string): Promise<{ deleted: boolean }> =>
    requestJson<{ deleted: boolean }>(
      `/api/memory/memories/${encodeURIComponent(memoryId)}`,
      { method: "DELETE" }
    ),

  importMemories: (rawText: string): Promise<MemoryImportResponse> =>
    requestJson<MemoryImportResponse>("/api/memory/import", {
      method: "POST",
      body: JSON.stringify({ raw_text: rawText }),
    }),

  // Atlas Voice Hochdeutsch Turn + Gemini Audio-Fallback
  sendVoiceTurn: (
    params: {
      message: string;
      history?: Array<{ role: "user" | "model"; content: string }>;
      attachments?: ChatAttachmentPayload[];
      model?: string;
    },
    signal?: AbortSignal
  ): Promise<VoiceTurnResponse> =>
    requestJson<VoiceTurnResponse>("/api/voice/turn", {
      method: "POST",
      body: JSON.stringify({
        message: params.message,
        history: params.history || [],
        attachments: params.attachments || [],
        model: params.model || null,
      }),
      signal,
    }),

  sendVoiceAudioTurn: (
    audioBlob: Blob,
    history: Array<{ role: "user" | "model"; content: string }> = [],
    signal?: AbortSignal
  ): Promise<VoiceAudioTurnResponse> => {
    const fd = new FormData();
    fd.append("audio_file", audioBlob, "voice_recording.webm");
    fd.append("history_json", JSON.stringify(history));
    return requestJson<VoiceAudioTurnResponse>("/api/voice/audio-turn", {
      method: "POST",
      body: fd,
      signal,
    });
  },

  // Gedächtnis & Knowledge Graph
  listMemoryItems: (category?: string, query?: string): Promise<MemoryItem[]> => {
    const params = new URLSearchParams();
    if (category) params.set("category", category);
    if (query) params.set("q", query);
    const qs = params.toString();
    return requestJson<MemoryItem[]>(`/api/memory/items${qs ? `?${qs}` : ""}`);
  },

  createMemoryItem: (payload: {
    title: string;
    content: string;
    category: MemoryCategory;
    tags?: string;
    pinned?: boolean;
  }): Promise<MemoryItem> =>
    requestJson<MemoryItem>("/api/memory/items", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  updateMemoryItem: (
    itemId: string,
    payload: Partial<{
      title: string;
      content: string;
      category: MemoryCategory;
      tags: string;
      pinned: boolean;
    }>
  ): Promise<MemoryItem> =>
    requestJson<MemoryItem>(`/api/memory/items/${encodeURIComponent(itemId)}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),

  deleteMemoryItem: (itemId: string): Promise<{ deleted: boolean }> =>
    requestJson<{ deleted: boolean }>(`/api/memory/items/${encodeURIComponent(itemId)}`, {
      method: "DELETE",
    }),

  getKnowledgeGraph: (): Promise<{
    nodes: KnowledgeGraphNode[];
    edges: KnowledgeGraphEdge[];
  }> => requestJson("/api/memory/graph"),

  askSecondBrain: (
    query: string
  ): Promise<{ answer: string; sources_checked: number }> =>
    requestJson("/api/memory/ask", {
      method: "POST",
      body: JSON.stringify({ query }),
    }),

  // Voice-Agent WebSocket URL
  getVoiceWebSocketUrl: (model?: string, voice?: string): string => {
    const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
    const params = new URLSearchParams();
    if (model) params.set("model", model);
    if (voice) params.set("voice", voice);
    const qs = params.toString();
    return `${proto}//${window.location.host}/api/voice/ws${qs ? `?${qs}` : ""}`;
  },
};
