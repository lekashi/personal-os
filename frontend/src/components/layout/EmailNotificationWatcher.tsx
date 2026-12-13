import React, { useEffect, useRef, useState } from "react";
import { Loader2, Mail, Reply, Send, X } from "lucide-react";
import { ApiError, api } from "../../services/api";
import type { EmailNotificationItem } from "../../types";

function extractEmailAddress(sender: string): string {
  const match = sender.match(/<([^>]+@[^>]+)>/);
  if (match) return match[1].trim();
  const plain = sender.match(/[^\s]+@[^\s]+/);
  return plain ? plain[0].trim() : sender.trim();
}

export const EmailNotificationWatcher: React.FC = () => {
  const [toasts, setToasts] = useState<EmailNotificationItem[]>([]);
  const [replyTarget, setReplyTarget] = useState<EmailNotificationItem | null>(null);
  const [replyBody, setReplyBody] = useState<string>("");
  const [sending, setSending] = useState<boolean>(false);
  const [replyFeedback, setReplyFeedback] = useState<string>("");

  const seenIdsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    let active = true;

    const poll = async () => {
      try {
        const list = await api.getUnreadEmails(false);
        if (!active || list.length === 0) return;

        for (const item of list) {
          if (item.notified_ui || seenIdsRef.current.has(item.id)) continue;
          seenIdsRef.current.add(item.id);

          setToasts((prev) =>
            prev.some((t) => t.id === item.id) ? prev : [item, ...prev].slice(0, 3)
          );
          void api.markEmailUiNotified(item.id).catch(() => undefined);
        }
      } catch {
        // Offline ignorieren
      }
    };

    void poll();
    const timer = window.setInterval(() => {
      void poll();
    }, 25_000);

    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, []);

  const handleOpenReply = (item: EmailNotificationItem) => {
    setReplyTarget(item);
    setReplyBody("");
    setReplyFeedback("");
  };

  const handleSendReply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!replyTarget || !replyBody.trim()) return;
    setSending(true);
    setReplyFeedback("");
    try {
      const toAddr = extractEmailAddress(replyTarget.sender);
      const subj = replyTarget.subject.toLowerCase().startsWith("re:")
        ? replyTarget.subject
        : `Re: ${replyTarget.subject}`;
      await api.sendEmailReply({
        to: toAddr,
        subject: subj,
        body: replyBody.trim(),
      });
      setToasts((prev) => prev.filter((t) => t.id !== replyTarget.id));
      setReplyTarget(null);
      setReplyBody("");
    } catch (err) {
      setReplyFeedback(
        err instanceof ApiError ? err.message : "Antwort konnte nicht gesendet werden."
      );
    } finally {
      setSending(false);
    }
  };

  return (
    <>
      {/* Live-Pop-up-Toasts für neue E-Mails (auf jeder Seite sichtbar) */}
      {toasts.length > 0 && (
        <div className="fixed left-4 bottom-12 z-[100] flex w-96 max-w-[92vw] flex-col gap-2.5">
          {toasts.map((item) => (
            <div
              key={item.id}
              className="rounded-2xl border border-emerald-500/45 bg-white p-4 shadow-2xl ring-1 ring-emerald-500/20 dark:bg-zinc-900"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2 text-emerald-600 dark:text-emerald-400">
                  <Mail className="h-4 w-4" />
                  <span className="text-xs font-bold uppercase tracking-wider">
                    Neue E-Mail eingetroffen
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setToasts((prev) => prev.filter((t) => t.id !== item.id))}
                  className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-zinc-800"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="mt-1.5 text-xs font-semibold text-slate-800 dark:text-zinc-200">
                {item.sender}
              </div>
              <div className="text-xs font-bold text-slate-900 dark:text-zinc-100">
                {item.subject}
              </div>
              <p className="mt-1.5 rounded-xl bg-slate-50 p-2.5 text-xs leading-relaxed text-slate-600 dark:bg-zinc-950/70 dark:text-zinc-300">
                {item.summary}
              </p>

              <div className="mt-3 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => handleOpenReply(item)}
                  className="flex items-center gap-1.5 rounded-xl bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-500"
                >
                  <Reply className="h-3.5 w-3.5" />
                  <span>Öffnen / Antworten</span>
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Schnelles Antwort-Modal */}
      {replyTarget && (
        <div className="fixed inset-0 z-[120] flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
          <div className="w-full max-w-lg rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl dark:border-zinc-800 dark:bg-zinc-900">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3 dark:border-zinc-800">
              <div className="flex items-center gap-2">
                <Mail className="h-4 w-4 text-indigo-500" />
                <h3 className="text-sm font-bold text-slate-900 dark:text-zinc-100">
                  E-Mail ansehen & antworten
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setReplyTarget(null)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 dark:hover:bg-zinc-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-3 space-y-2 text-xs">
              <div>
                <strong>Von:</strong> {replyTarget.sender}
              </div>
              <div>
                <strong>Betreff:</strong> {replyTarget.subject}
              </div>
              <div className="max-h-36 overflow-y-auto whitespace-pre-wrap rounded-xl border border-slate-200 bg-slate-50 p-3 text-slate-700 dark:border-zinc-800 dark:bg-zinc-950/60 dark:text-zinc-300">
                {replyTarget.snippet || replyTarget.summary}
              </div>
            </div>

            <form onSubmit={(e) => void handleSendReply(e)} className="mt-4 space-y-3">
              <textarea
                rows={4}
                value={replyBody}
                onChange={(e) => setReplyBody(e.target.value)}
                placeholder="Deine Antwort…"
                className="w-full rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs outline-none focus:border-indigo-500 dark:border-zinc-700 dark:bg-zinc-800"
              />
              {replyFeedback && (
                <p className="text-xs font-semibold text-rose-500">{replyFeedback}</p>
              )}
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setReplyTarget(null)}
                  className="rounded-xl border border-slate-200 px-3.5 py-2 text-xs font-semibold dark:border-zinc-700"
                >
                  Schließen
                </button>
                <button
                  type="submit"
                  disabled={!replyBody.trim() || sending}
                  className="flex items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-500 disabled:opacity-50"
                >
                  {sending ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Send className="h-3.5 w-3.5" />
                  )}
                  <span>Senden</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </>
  );
};
