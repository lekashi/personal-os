import React, { useCallback, useEffect, useRef, useState } from "react";
import { CheckCircle2, Loader2, Mail, Reply, Send, ShieldAlert, Trash2, X } from "lucide-react";
import { ApiError, api } from "../../services/api";
import type { EmailDraftItem, EmailNotificationItem } from "../../types";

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

  // Human-in-the-Loop E-Mail-Entwürfe zur expliziten Freigabe
  const [pendingDrafts, setPendingDrafts] = useState<EmailDraftItem[]>([]);
  const [activeDraft, setActiveDraft] = useState<EmailDraftItem | null>(null);
  const [draftTo, setDraftTo] = useState<string>("");
  const [draftSubject, setDraftSubject] = useState<string>("");
  const [draftBody, setDraftBody] = useState<string>("");
  const [draftBusy, setDraftBusy] = useState<boolean>(false);
  const [draftFeedback, setDraftFeedback] = useState<string>("");

  const seenIdsRef = useRef<Set<string>>(new Set());

  const fetchPendingDrafts = useCallback(async () => {
    try {
      const drafts = await api.listEmailDrafts("pending_approval");
      setPendingDrafts(drafts);
    } catch {
      // Offline ignorieren
    }
  }, []);

  useEffect(() => {
    let active = true;

    const poll = async () => {
      try {
        const list = await api.getUnreadEmails(false);
        if (active && list.length > 0) {
          for (const item of list) {
            if (item.notified_ui || seenIdsRef.current.has(item.id)) continue;
            seenIdsRef.current.add(item.id);

            setToasts((prev) =>
              prev.some((t) => t.id === item.id) ? prev : [item, ...prev].slice(0, 3)
            );
            void api.markEmailUiNotified(item.id).catch(() => undefined);
          }
        }
      } catch {
        // Offline ignorieren
      }
      if (active) {
        await fetchPendingDrafts();
      }
    };

    const handleDraftCreated = () => {
      void fetchPendingDrafts();
    };
    window.addEventListener("atlas:email-draft-created", handleDraftCreated);

    void poll();
    const timer = window.setInterval(() => {
      void poll();
    }, 20_000);

    return () => {
      active = false;
      window.removeEventListener("atlas:email-draft-created", handleDraftCreated);
      window.clearInterval(timer);
    };
  }, [fetchPendingDrafts]);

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

  const handleOpenDraft = (draft: EmailDraftItem) => {
    setActiveDraft(draft);
    setDraftTo(draft.to_address);
    setDraftSubject(draft.subject);
    setDraftBody(draft.body);
    setDraftFeedback("");
  };

  const handleApproveDraft = async (draft: EmailDraftItem, useEdited = false) => {
    setDraftBusy(true);
    setDraftFeedback("");
    try {
      await api.approveEmailDraft(
        draft.id,
        useEdited
          ? {
              to_address: draftTo.trim(),
              subject: draftSubject.trim(),
              body: draftBody.trim(),
            }
          : undefined
      );
      setPendingDrafts((prev) => prev.filter((d) => d.id !== draft.id));
      if (activeDraft?.id === draft.id) {
        setActiveDraft(null);
      }
    } catch (err) {
      setDraftFeedback(
        err instanceof ApiError ? err.message : "E-Mail konnte nicht gesendet werden."
      );
    } finally {
      setDraftBusy(false);
    }
  };

  const handleRejectDraft = async (draftId: string) => {
    setDraftBusy(true);
    try {
      await api.rejectEmailDraft(draftId);
      setPendingDrafts((prev) => prev.filter((d) => d.id !== draftId));
      if (activeDraft?.id === draftId) {
        setActiveDraft(null);
      }
    } catch {
      // ignore
    } finally {
      setDraftBusy(false);
    }
  };

  return (
    <>
      {/* Human-in-the-Loop Freigabe-Karten für E-Mail-Entwürfe (rechts unten über Statusbar) */}
      {pendingDrafts.length > 0 && (
        <div className="fixed right-4 bottom-12 z-[105] flex w-[26rem] max-w-[94vw] flex-col gap-2.5">
          {pendingDrafts.slice(0, 2).map((draft) => (
            <div
              key={draft.id}
              className="rounded-2xl border border-amber-500/50 bg-white p-4 shadow-2xl ring-1 ring-amber-500/20 dark:bg-zinc-900"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2 text-amber-600 dark:text-amber-400">
                  <ShieldAlert className="h-4 w-4 shrink-0" />
                  <span className="text-xs font-bold uppercase tracking-wider">
                    E-Mail-Freigabe erforderlich
                  </span>
                </div>
                <button
                  type="button"
                  disabled={draftBusy}
                  onClick={() => void handleRejectDraft(draft.id)}
                  title="Entwurf verwerfen"
                  className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-rose-500 dark:hover:bg-zinc-800"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="mt-2 space-y-1 text-xs">
                <div className="text-slate-700 dark:text-zinc-300">
                  <strong>An:</strong> {draft.to_address}
                </div>
                <div className="font-semibold text-slate-900 dark:text-zinc-100">
                  <strong>Betreff:</strong> {draft.subject}
                </div>
                <p className="mt-1.5 max-h-28 overflow-y-auto whitespace-pre-wrap rounded-xl border border-slate-200 bg-slate-50 p-2.5 text-[11px] leading-relaxed text-slate-700 dark:border-zinc-800 dark:bg-zinc-950/70 dark:text-zinc-300">
                  {draft.body}
                </p>
              </div>

              {draftFeedback && !activeDraft && (
                <p className="mt-2 text-[11px] font-semibold text-rose-500">{draftFeedback}</p>
              )}

              <div className="mt-3 flex flex-wrap items-center justify-end gap-2">
                <button
                  type="button"
                  disabled={draftBusy}
                  onClick={() => void handleRejectDraft(draft.id)}
                  className="flex items-center gap-1 rounded-xl border border-rose-500/35 bg-rose-500/10 px-2.5 py-1.5 text-xs font-semibold text-rose-600 hover:bg-rose-500/20 disabled:opacity-50 dark:text-rose-400"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span>Verwerfen</span>
                </button>
                <button
                  type="button"
                  disabled={draftBusy}
                  onClick={() => handleOpenDraft(draft)}
                  className="rounded-xl border border-slate-200 px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-zinc-700 dark:text-zinc-200 dark:hover:bg-zinc-800"
                >
                  Bearbeiten
                </button>
                <button
                  type="button"
                  disabled={draftBusy}
                  onClick={() => void handleApproveDraft(draft, false)}
                  className="flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white shadow-sm hover:bg-emerald-500 disabled:opacity-50"
                >
                  {draftBusy ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <CheckCircle2 className="h-3.5 w-3.5" />
                  )}
                  <span>Jetzt senden</span>
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Bearbeiten & Freigeben Modal für E-Mail-Entwurf */}
      {activeDraft && (
        <div className="fixed inset-0 z-[125] flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
          <div className="w-full max-w-lg rounded-2xl border border-amber-500/40 bg-white p-5 shadow-2xl dark:bg-zinc-900">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3 dark:border-zinc-800">
              <div className="flex items-center gap-2 text-amber-600 dark:text-amber-400">
                <ShieldAlert className="h-4 w-4" />
                <h3 className="text-sm font-bold text-slate-900 dark:text-zinc-100">
                  E-Mail-Entwurf prüfen & freigeben
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setActiveDraft(null)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 dark:hover:bg-zinc-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-3 space-y-3 text-xs">
              <div>
                <label className="mb-1 block font-semibold text-slate-700 dark:text-zinc-300">
                  Empfänger
                </label>
                <input
                  type="email"
                  value={draftTo}
                  onChange={(e) => setDraftTo(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 outline-none focus:border-indigo-500 dark:border-zinc-700 dark:bg-zinc-800"
                />
              </div>
              <div>
                <label className="mb-1 block font-semibold text-slate-700 dark:text-zinc-300">
                  Betreff
                </label>
                <input
                  type="text"
                  value={draftSubject}
                  onChange={(e) => setDraftSubject(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 outline-none focus:border-indigo-500 dark:border-zinc-700 dark:bg-zinc-800"
                />
              </div>
              <div>
                <label className="mb-1 block font-semibold text-slate-700 dark:text-zinc-300">
                  Nachricht
                </label>
                <textarea
                  rows={6}
                  value={draftBody}
                  onChange={(e) => setDraftBody(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 bg-slate-50 p-3 outline-none focus:border-indigo-500 dark:border-zinc-700 dark:bg-zinc-800"
                />
              </div>

              {draftFeedback && (
                <p className="text-xs font-semibold text-rose-500">{draftFeedback}</p>
              )}

              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  disabled={draftBusy}
                  onClick={() => void handleRejectDraft(activeDraft.id)}
                  className="rounded-xl border border-rose-500/35 px-3.5 py-2 text-xs font-semibold text-rose-600 hover:bg-rose-500/10 dark:text-rose-400"
                >
                  Verwerfen
                </button>
                <button
                  type="button"
                  disabled={draftBusy || !draftTo.trim() || !draftBody.trim()}
                  onClick={() => void handleApproveDraft(activeDraft, true)}
                  className="flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
                >
                  {draftBusy ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Send className="h-3.5 w-3.5" />
                  )}
                  <span>Freigeben & Senden</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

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
