import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  Brain,
  Check,
  Database,
  Download,
  Edit3,
  Loader2,
  Network,
  Plus,
  Search,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { useApp } from "../../context/AppContext";
import { ApiError, api } from "../../services/api";
import type {
  KnowledgeGraphEdge,
  KnowledgeGraphNode,
  MemoryFact,
  MemoryFactCategory,
  MemoryFactSource,
} from "../../types";
import { RichContent } from "../common/RichContent";

const CATEGORY_META: Record<
  MemoryFactCategory,
  { label: string; badgeClass: string }
> = {
  person: {
    label: "Person",
    badgeClass: "bg-sky-500/15 text-sky-700 dark:text-sky-300",
  },
  studium: {
    label: "Studium",
    badgeClass: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
  },
  praeferenz: {
    label: "Präferenz",
    badgeClass: "bg-amber-500/15 text-amber-700 dark:text-amber-300",
  },
  projekt: {
    label: "Projekt",
    badgeClass: "bg-purple-500/15 text-purple-700 dark:text-purple-300",
  },
  allgemein: {
    label: "Allgemein",
    badgeClass: "bg-indigo-500/15 text-indigo-700 dark:text-indigo-300",
  },
};

const SOURCE_LABELS: Record<MemoryFactSource, string> = {
  auto_chat: "Auto-Chat",
  auto_voice: "Auto-Voice",
  manual: "Manuell",
  gemini_import: "Gemini-Import",
};

const KIND_COLORS: Record<string, string> = {
  core: "#4f46e5",
  course: "#10b981",
  exam: "#f43f5e",
  person: "#0ea5e9",
  studium: "#10b981",
  praeferenz: "#f59e0b",
  projekt: "#8b5cf6",
  allgemein: "#6366f1",
};

export const MemoryTab: React.FC = () => {
  const { activeSubSection, setActiveSubSection, refreshStatus } = useApp();

  // Standard-Ansicht: Erinnerungen ("notes" / "default"), Knowledge Graph ("graph"), KI-Suche ("search")
  const viewMode =
    activeSubSection === "graph"
      ? "graph"
      : activeSubSection === "search"
      ? "search"
      : "memories";

  const [memories, setMemories] = useState<MemoryFact[]>([]);
  const [graph, setGraph] = useState<{
    nodes: KnowledgeGraphNode[];
    edges: KnowledgeGraphEdge[];
  }>({ nodes: [], edges: [] });
  const [selectedNode, setSelectedNode] = useState<KnowledgeGraphNode | null>(null);

  // Filter & Suche
  const [categoryFilter, setCategoryFilter] = useState<string>("all");
  const [searchText, setSearchText] = useState<string>("");

  // Manuell hinzufügen
  const [newCategory, setNewCategory] = useState<MemoryFactCategory>("person");
  const [newContent, setNewContent] = useState<string>("");
  const [saving, setSaving] = useState<boolean>(false);

  // Inline Bearbeiten
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editCategory, setEditCategory] = useState<MemoryFactCategory>("allgemein");
  const [editContent, setEditContent] = useState<string>("");

  // „Aus Gemini importieren“-Modal
  const [importModalOpen, setImportModalOpen] = useState<boolean>(false);
  const [importRawText, setImportRawText] = useState<string>("");
  const [importing, setImporting] = useState<boolean>(false);
  const [banner, setBanner] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  // Semantische KI-Suche
  const [askQuery, setAskQuery] = useState<string>("");
  const [askAnswer, setAskAnswer] = useState<string>("");
  const [asking, setAsking] = useState<boolean>(false);

  const notify = (type: "ok" | "err", text: string) => {
    setBanner({ type, text });
    window.setTimeout(() => {
      setBanner((prev) => (prev?.text === text ? null : prev));
    }, 6000);
  };

  const loadMemoryData = useCallback(async () => {
    try {
      const [list, g] = await Promise.all([
        api.listMemories(),
        api.getKnowledgeGraph(),
      ]);
      setMemories(list);
      setGraph(g);
    } catch {
      // ignore offline
    }
  }, []);

  useEffect(() => {
    void loadMemoryData();
  }, [loadMemoryData]);

  const handleAddMemory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newContent.trim()) return;
    setSaving(true);
    try {
      await api.createMemory({
        category: newCategory,
        content: newContent.trim(),
      });
      setNewContent("");
      await loadMemoryData();
      notify("ok", "Neuer Fakt dauerhaft im Langzeitgedächtnis gespeichert.");
    } catch (err) {
      notify("err", err instanceof ApiError ? err.message : "Speichern fehlgeschlagen.");
    } finally {
      setSaving(false);
    }
  };

  const startEdit = (m: MemoryFact) => {
    setEditingId(m.id);
    setEditCategory(m.category);
    setEditContent(m.content);
  };

  const handleSaveEdit = async (id: string) => {
    if (!editContent.trim()) return;
    setSaving(true);
    try {
      await api.updateMemory(id, {
        category: editCategory,
        content: editContent.trim(),
      });
      setEditingId(null);
      await loadMemoryData();
      notify("ok", "Erinnerung aktualisiert.");
    } catch (err) {
      notify("err", err instanceof ApiError ? err.message : "Aktualisierung fehlgeschlagen.");
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteMemory = async (id: string) => {
    try {
      await api.deleteMemory(id);
      await loadMemoryData();
    } catch {
      // ignore
    }
  };

  const handleRunGeminiImport = async () => {
    if (!importRawText.trim()) return;
    setImporting(true);
    try {
      const res = await api.importMemories(importRawText);
      setImportModalOpen(false);
      setImportRawText("");
      await Promise.all([loadMemoryData(), refreshStatus()]);
      notify(
        "ok",
        `Gemini-Import abgeschlossen: ${res.added} neue Fakten gespeichert, ` +
          `${res.updated} aktualisiert, ${res.skipped_duplicates} Duplikat(e) übersprungen.`
      );
    } catch (err) {
      notify("err", err instanceof ApiError ? err.message : "Import fehlgeschlagen.");
    } finally {
      setImporting(false);
    }
  };

  const handleAskBrain = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!askQuery.trim()) return;
    setAsking(true);
    try {
      const res = await api.askSecondBrain(askQuery.trim());
      setAskAnswer(res.answer);
      await refreshStatus();
    } catch (err) {
      setAskAnswer(err instanceof ApiError ? err.message : "Suche fehlgeschlagen.");
    } finally {
      setAsking(false);
    }
  };

  const filteredMemories = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    return memories.filter((m) => {
      if (categoryFilter !== "all" && m.category !== categoryFilter) return false;
      if (!q) return true;
      return (
        m.content.toLowerCase().includes(q) ||
        m.category.toLowerCase().includes(q) ||
        m.source.toLowerCase().includes(q)
      );
    });
  }, [memories, categoryFilter, searchText]);

  const positionedGraph = useMemo(() => {
    const cx = 400;
    const cy = 210;
    const posMap = new Map<string, { x: number; y: number; node: KnowledgeGraphNode }>();
    if (graph.nodes.length === 0) return { list: [], posMap };

    const [core, ...others] = graph.nodes;
    posMap.set(core.id, { x: cx, y: cy, node: core });

    const innerRing = others.slice(0, 8);
    const outerRing = others.slice(8, 28);

    innerRing.forEach((n, idx) => {
      const angle = (2 * Math.PI * idx) / Math.max(1, innerRing.length) - Math.PI / 2;
      posMap.set(n.id, {
        x: cx + Math.cos(angle) * 125,
        y: cy + Math.sin(angle) * 105,
        node: n,
      });
    });

    outerRing.forEach((n, idx) => {
      const angle = (2 * Math.PI * idx) / Math.max(1, outerRing.length) - Math.PI / 4;
      posMap.set(n.id, {
        x: cx + Math.cos(angle) * 265,
        y: cy + Math.sin(angle) * 165,
        node: n,
      });
    });

    return { list: Array.from(posMap.values()), posMap };
  }, [graph.nodes]);

  return (
    <div className="flex h-full flex-col bg-slate-50 dark:bg-zinc-950">
      {/* Kopfzeile mit Sub-Tabs & „Aus Gemini importieren“-Button */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-white px-4 py-2.5 dark:border-zinc-800 dark:bg-zinc-900/80">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setActiveSubSection("notes")}
            className={`flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold transition sm:text-sm ${
              viewMode === "memories"
                ? "bg-indigo-600 text-white"
                : "text-slate-600 hover:bg-slate-100 dark:text-zinc-400 dark:hover:bg-zinc-800"
            }`}
          >
            <Database className="h-4 w-4" />
            <span>Erinnerungen ({memories.length})</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveSubSection("graph")}
            className={`flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold transition sm:text-sm ${
              viewMode === "graph"
                ? "bg-indigo-600 text-white"
                : "text-slate-600 hover:bg-slate-100 dark:text-zinc-400 dark:hover:bg-zinc-800"
            }`}
          >
            <Network className="h-4 w-4" />
            <span>Knowledge Graph</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveSubSection("search")}
            className={`flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold transition sm:text-sm ${
              viewMode === "search"
                ? "bg-indigo-600 text-white"
                : "text-slate-600 hover:bg-slate-100 dark:text-zinc-400 dark:hover:bg-zinc-800"
            }`}
          >
            <Search className="h-4 w-4" />
            <span>Semantische KI-Suche</span>
          </button>
        </div>

        <button
          type="button"
          onClick={() => setImportModalOpen(true)}
          className="flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-1.5 text-xs font-semibold text-white shadow-sm transition hover:bg-emerald-500 sm:text-sm"
        >
          <Download className="h-4 w-4" />
          <span>Aus Gemini importieren</span>
        </button>
      </div>

      {banner && (
        <div
          className={`mx-4 mt-3 rounded-xl border px-4 py-2.5 text-xs font-semibold ${
            banner.type === "ok"
              ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-800 dark:text-emerald-200"
              : "border-rose-500/40 bg-rose-500/10 text-rose-800 dark:text-rose-200"
          }`}
        >
          {banner.text}
        </div>
      )}

      <div className="flex-1 overflow-y-auto p-4 sm:p-6">
        <div className="mx-auto max-w-5xl space-y-6 pb-10">
          {/* ==================== 1. ERINNERUNGEN ÜBERSICHT ==================== */}
          {viewMode === "memories" && (
            <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
              {/* Links: Manuell hinzufügen */}
              <form
                onSubmit={(e) => void handleAddMemory(e)}
                className="h-fit rounded-2xl border border-slate-200 bg-white p-4 shadow-sm dark:border-zinc-800 dark:bg-zinc-900"
              >
                <div className="flex items-center gap-2">
                  <Brain className="h-4 w-4 text-indigo-500" />
                  <h2 className="text-sm font-bold text-slate-900 dark:text-zinc-100">
                    Erinnerung manuell hinzufügen
                  </h2>
                </div>
                <p className="mt-1 text-[11px] text-slate-500 dark:text-zinc-400">
                  Wird automatisch in jeden Text-Chat, Atlas Voice und das Tages-Briefing injiziert.
                </p>

                <div className="mt-3 space-y-2.5">
                  <select
                    value={newCategory}
                    onChange={(e) => setNewCategory(e.target.value as MemoryFactCategory)}
                    className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-semibold outline-none focus:border-indigo-500 dark:border-zinc-700 dark:bg-zinc-800"
                  >
                    {(Object.keys(CATEGORY_META) as MemoryFactCategory[]).map((k) => (
                      <option key={k} value={k}>
                        Kategorie: {CATEGORY_META[k].label}
                      </option>
                    ))}
                  </select>

                  <textarea
                    rows={3}
                    value={newContent}
                    onChange={(e) => setNewContent(e.target.value)}
                    placeholder="z. B. ‚Ich nutze ein Samsung Galaxy Tab S8 mit S-Pen für Vorlesungsmitschriften.‘"
                    className="w-full rounded-xl border border-slate-200 bg-slate-50 p-2.5 text-xs outline-none focus:border-indigo-500 dark:border-zinc-700 dark:bg-zinc-800"
                  />

                  <button
                    type="submit"
                    disabled={!newContent.trim() || saving}
                    className="flex w-full items-center justify-center gap-1.5 rounded-xl bg-indigo-600 py-2 text-xs font-semibold text-white hover:bg-indigo-500 disabled:opacity-50"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>Fakt speichern</span>
                  </button>
                </div>
              </form>

              {/* Rechts: Filterbare Liste aller Erinnerungen */}
              <div className="space-y-3 lg:col-span-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap gap-1.5">
                    <button
                      type="button"
                      onClick={() => setCategoryFilter("all")}
                      className={`rounded-xl px-2.5 py-1 text-xs font-semibold transition ${
                        categoryFilter === "all"
                          ? "bg-indigo-600 text-white"
                          : "border border-slate-200 bg-white text-slate-600 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-400"
                      }`}
                    >
                      Alle ({memories.length})
                    </button>
                    {(Object.keys(CATEGORY_META) as MemoryFactCategory[]).map((cat) => (
                      <button
                        key={cat}
                        type="button"
                        onClick={() => setCategoryFilter(cat)}
                        className={`rounded-xl px-2.5 py-1 text-xs font-semibold transition ${
                          categoryFilter === cat
                            ? "bg-indigo-600 text-white"
                            : "border border-slate-200 bg-white text-slate-600 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-400"
                        }`}
                      >
                        {CATEGORY_META[cat].label}
                      </button>
                    ))}
                  </div>

                  <div className="relative">
                    <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-400" />
                    <input
                      type="text"
                      value={searchText}
                      onChange={(e) => setSearchText(e.target.value)}
                      placeholder="Erinnerungen durchsuchen…"
                      className="rounded-xl border border-slate-200 bg-white py-1.5 pl-8 pr-3 text-xs outline-none focus:border-indigo-500 dark:border-zinc-800 dark:bg-zinc-900"
                    />
                  </div>
                </div>

                {filteredMemories.length === 0 ? (
                  <div className="rounded-2xl border border-dashed border-slate-300 bg-white/50 p-8 text-center text-xs text-slate-400 dark:border-zinc-800 dark:bg-zinc-900/40">
                    Noch keine Erinnerungen in dieser Kategorie. Atlas merkt sich automatisch neue
                    Fakten aus deinen Chats & Sprachgesprächen — oder importiere sie oben rechts aus
                    Gemini.
                  </div>
                ) : (
                  filteredMemories.map((m) => {
                    const cMeta = CATEGORY_META[m.category] || CATEGORY_META.allgemein;
                    const isEditing = editingId === m.id;

                    return (
                      <div
                        key={m.id}
                        className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm dark:border-zinc-800 dark:bg-zinc-900"
                      >
                        {isEditing ? (
                          <div className="space-y-2.5">
                            <select
                              value={editCategory}
                              onChange={(e) =>
                                setEditCategory(e.target.value as MemoryFactCategory)
                              }
                              className="rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-semibold dark:border-zinc-700 dark:bg-zinc-800"
                            >
                              {(Object.keys(CATEGORY_META) as MemoryFactCategory[]).map((k) => (
                                <option key={k} value={k}>
                                  {CATEGORY_META[k].label}
                                </option>
                              ))}
                            </select>
                            <textarea
                              rows={2}
                              value={editContent}
                              onChange={(e) => setEditContent(e.target.value)}
                              className="w-full rounded-xl border border-slate-200 bg-slate-50 p-2.5 text-xs outline-none focus:border-indigo-500 dark:border-zinc-700 dark:bg-zinc-800"
                            />
                            <div className="flex justify-end gap-2">
                              <button
                                type="button"
                                onClick={() => setEditingId(null)}
                                className="rounded-lg border border-slate-200 px-3 py-1 text-xs dark:border-zinc-700"
                              >
                                Abbrechen
                              </button>
                              <button
                                type="button"
                                disabled={saving}
                                onClick={() => void handleSaveEdit(m.id)}
                                className="flex items-center gap-1 rounded-lg bg-indigo-600 px-3 py-1 text-xs font-semibold text-white hover:bg-indigo-500"
                              >
                                <Check className="h-3.5 w-3.5" />
                                <span>Speichern</span>
                              </button>
                            </div>
                          </div>
                        ) : (
                          <div className="flex items-start justify-between gap-3">
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <span
                                  className={`rounded-md px-2 py-0.5 text-[10px] font-bold ${cMeta.badgeClass}`}
                                >
                                  {cMeta.label}
                                </span>
                                <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[10px] font-medium text-slate-500 dark:bg-zinc-800 dark:text-zinc-400">
                                  {SOURCE_LABELS[m.source] || m.source}
                                </span>
                              </div>
                              <p className="mt-1.5 whitespace-pre-wrap text-sm leading-relaxed text-slate-800 dark:text-zinc-200">
                                {m.content}
                              </p>
                            </div>

                            <div className="flex shrink-0 items-center gap-1">
                              <button
                                type="button"
                                onClick={() => startEdit(m)}
                                title="Bearbeiten"
                                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-indigo-500 dark:hover:bg-zinc-800"
                              >
                                <Edit3 className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleDeleteMemory(m.id)}
                                title="Löschen"
                                className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-500/10 hover:text-rose-500"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          )}

          {/* ==================== 2. KNOWLEDGE GRAPH ==================== */}
          {viewMode === "graph" && (
            <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-zinc-800 dark:bg-zinc-900">
              <div className="mb-3">
                <h2 className="text-base font-bold text-slate-900 dark:text-zinc-100">
                  Atlas Personal Knowledge Graph
                </h2>
                <p className="text-xs text-slate-500 dark:text-zinc-400">
                  Verknüpft Studienfächer, Klausuren und dein Langzeitgedächtnis (tippe auf Knoten für Details)
                </p>
              </div>

              <div className="overflow-hidden rounded-xl border border-slate-200 bg-slate-950">
                <svg viewBox="0 0 800 420" className="h-[360px] w-full select-none sm:h-[420px]">
                  {graph.edges.map((ed, idx) => {
                    const s = positionedGraph.posMap.get(ed.source);
                    const t = positionedGraph.posMap.get(ed.target);
                    if (!s || !t) return null;
                    return (
                      <line
                        key={idx}
                        x1={s.x}
                        y1={s.y}
                        x2={t.x}
                        y2={t.y}
                        stroke="rgba(148,163,184,0.28)"
                        strokeWidth={1.5}
                      />
                    );
                  })}

                  {positionedGraph.list.map(({ x, y, node }) => {
                    const color = KIND_COLORS[node.kind] || "#6366f1";
                    const isCore = node.kind === "core";
                    return (
                      <g
                        key={node.id}
                        onClick={() => setSelectedNode(node)}
                        className="cursor-pointer"
                      >
                        <circle
                          cx={x}
                          cy={y}
                          r={isCore ? 24 : 14}
                          fill={color}
                          stroke="#ffffff"
                          strokeWidth={selectedNode?.id === node.id ? 3 : 1.5}
                        />
                        <text
                          x={x}
                          y={y + (isCore ? 38 : 26)}
                          textAnchor="middle"
                          fill="#e2e8f0"
                          fontSize={isCore ? 13 : 11}
                          fontWeight={isCore ? "bold" : "normal"}
                        >
                          {node.label.length > 22 ? `${node.label.slice(0, 22)}…` : node.label}
                        </text>
                      </g>
                    );
                  })}
                </svg>
              </div>

              {selectedNode && (
                <div className="mt-3 rounded-xl border border-indigo-500/30 bg-indigo-500/10 p-3.5 text-xs">
                  <div className="font-bold text-indigo-700 dark:text-indigo-300">
                    {selectedNode.label} ({selectedNode.kind})
                  </div>
                  <p className="mt-1 text-slate-700 dark:text-zinc-300">{selectedNode.detail}</p>
                </div>
              )}
            </div>
          )}

          {/* ==================== 3. SEMANTISCHE KI-SUCHE ==================== */}
          {viewMode === "search" && (
            <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-zinc-800 dark:bg-zinc-900">
              <h2 className="text-base font-bold text-slate-900 dark:text-zinc-100">
                Semantische Suche im Langzeitgedächtnis & Skript-Archiv
              </h2>
              <form onSubmit={(e) => void handleAskBrain(e)} className="mt-3 flex gap-2">
                <input
                  type="text"
                  value={askQuery}
                  onChange={(e) => setAskQuery(e.target.value)}
                  placeholder="Frage dein Gedächtnis (z. B. ‚Was weißt du über mein Studium und meine Projekte?‘)"
                  className="flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs outline-none focus:border-indigo-500 sm:text-sm dark:border-zinc-700 dark:bg-zinc-800"
                />
                <button
                  type="submit"
                  disabled={!askQuery.trim() || asking}
                  className="flex items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2.5 text-xs font-semibold text-white hover:bg-indigo-500 disabled:opacity-50"
                >
                  {asking ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Sparkles className="h-4 w-4" />
                  )}
                  <span>Suchen</span>
                </button>
              </form>

              {askAnswer && (
                <div className="mt-4 rounded-xl border border-slate-200 bg-slate-50 p-4 dark:border-zinc-800 dark:bg-zinc-950/60">
                  <RichContent content={askAnswer} />
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* ==================== MODAL: AUS GEMINI IMPORTIEREN ==================== */}
      {importModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
          <div className="w-full max-w-2xl rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl dark:border-zinc-800 dark:bg-zinc-900">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3 dark:border-zinc-800">
              <div className="flex items-center gap-2">
                <Sparkles className="h-5 w-5 text-emerald-500" />
                <h2 className="text-base font-bold text-slate-900 dark:text-zinc-100">
                  Erinnerungen aus Gemini importieren
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setImportModalOpen(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 dark:hover:bg-zinc-800"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <p className="mt-3 text-xs leading-relaxed text-slate-500 dark:text-zinc-400">
              Füge beliebigen Rohtext, kopierte „Gespeicherte Infos“ aus der Gemini-App, Markdown
              oder JSON ein. Atlas extrahiert daraus automatisch einzelne, saubere Fakten, ordnet
              sie den Kategorien (<em>Person, Studium, Präferenz, Projekt, Allgemein</em>) zu und
              filtert Duplikate heraus.
            </p>

            <textarea
              rows={9}
              value={importRawText}
              onChange={(e) => setImportRawText(e.target.value)}
              placeholder="- Ich heiße Leon und studiere …&#10;- Ich nutze ein Samsung Galaxy Tab S8 …&#10;- Mein Personal OS heißt Atlas …"
              className="mt-3 w-full rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs leading-relaxed text-slate-900 outline-none focus:border-emerald-500 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100"
            />

            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                disabled={importing}
                onClick={() => setImportModalOpen(false)}
                className="rounded-xl border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-100 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800"
              >
                Abbrechen
              </button>
              <button
                type="button"
                disabled={!importRawText.trim() || importing}
                onClick={() => void handleRunGeminiImport()}
                className="flex items-center gap-2 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-emerald-500 disabled:opacity-50"
              >
                {importing ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Sparkles className="h-4 w-4" />
                )}
                <span>{importing ? "Analysiere & importiere…" : "Analysieren & Importieren"}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
