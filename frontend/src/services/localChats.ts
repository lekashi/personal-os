import type { ChatMessageItem, LocalChatSession } from "../types";

const LOCAL_CHATS_STORAGE_KEY = "personal_os_local_chats_v1";

function generateId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `local_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

export function deriveTitleFromText(text: string): string {
  const clean = text.trim().replace(/\s+/g, " ");
  if (!clean) return "Lokaler Chat";
  return clean.length > 46 ? `${clean.slice(0, 46)}…` : clean;
}

export const localChatsStore = {
  list(): LocalChatSession[] {
    try {
      const raw = localStorage.getItem(LOCAL_CHATS_STORAGE_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      return (parsed as LocalChatSession[]).sort(
        (a, b) => new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime()
      );
    } catch {
      return [];
    }
  },

  saveAll(sessions: LocalChatSession[]): void {
    try {
      localStorage.setItem(LOCAL_CHATS_STORAGE_KEY, JSON.stringify(sessions));
    } catch {
      // Speicherlimit erreicht
    }
  },

  get(id: string): LocalChatSession | undefined {
    return this.list().find((s) => s.id === id);
  },

  create(model: string, title = "Neuer lokaler Chat"): LocalChatSession {
    const now = new Date().toISOString();
    const session: LocalChatSession = {
      id: generateId(),
      title,
      model,
      created_at: now,
      updated_at: now,
      messages: [],
    };
    const all = this.list();
    this.saveAll([session, ...all]);
    return session;
  },

  appendMessages(
    sessionId: string,
    model: string,
    newMessages: Omit<ChatMessageItem, "id" | "created_at">[]
  ): LocalChatSession {
    const all = this.list();
    const now = new Date().toISOString();
    let target = all.find((s) => s.id === sessionId);

    const stamped: ChatMessageItem[] = newMessages.map((m) => ({
      ...m,
      id: generateId(),
      created_at: now,
    }));

    if (!target) {
      const firstUser = newMessages.find((m) => m.role === "user");
      target = {
        id: sessionId || generateId(),
        title: firstUser ? deriveTitleFromText(firstUser.content) : "Lokaler Chat",
        model,
        created_at: now,
        updated_at: now,
        messages: stamped,
      };
      this.saveAll([target, ...all]);
      return target;
    }

    if (
      (target.title === "Neuer lokaler Chat" || target.title === "Lokaler Chat") &&
      target.messages.length === 0
    ) {
      const firstUser = newMessages.find((m) => m.role === "user");
      if (firstUser) {
        target.title = deriveTitleFromText(firstUser.content);
      }
    }

    target.model = model;
    target.updated_at = now;
    target.messages = [...target.messages, ...stamped];
    this.saveAll(all);
    return target;
  },

  remove(sessionId: string): void {
    const filtered = this.list().filter((s) => s.id !== sessionId);
    this.saveAll(filtered);
  },
};
