import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  Brain,
  Database,
  Loader2,
  Network,
  Pin,
  Plus,
  Search,
  Sparkles,
  Trash2,
} from "lucide-react";
import { useApp } from "../../context/AppContext";
import { ApiError, api } from "../../services/api";
import type {
  KnowledgeGraphEdge,
  KnowledgeGraphNode,
  MemoryCategory,
  MemoryItem,
} from "../../types";
import { RichContent } from "../common/RichContent";

const CATEGORY_LABELS: Record<MemoryCategory, string> = {
  knowledge: "Wissen & Fakten",
  study: "Studium & Konzepte",
  project: "Projekt & Technik",
  preference: "Persönliche Präferenz",
  goal: "Ziel & Fokus",
};

const KIND_COLORS: Record<string, string> = {
  core: "#4f46e5",
  course: "#10b981",
  exam: "#f43f5e",
  knowledge: "#6366f1",
  study: "#0ea5e9",
  project: "#8b5cf6",
  preference: "#f59e0b",
  goal: "#14b8a6",
};

export const MemoryTab: React.FC = () => {
  const { activeSubSection, setActiveSubSection, refreshStatus } = useApp();

  const [items, setItems] = useState<MemoryItem[]>([]);
  const [graph, setGraph] = useState<{
    nodes: KnowledgeGraphNode[];
    edges: KnowledgeGraphEdge[];
  }>({ nodes: [], edges: [] });
  const [selectedNode, setSelectedNode] = useState<KnowledgeGraphNode | null>(null);

  // Neues Wissen Formular
  const [title, setTitle] = useState<string>("");
  const [content, setContent] = useState<string>("");
  const [category, setCategory] = useState<MemoryCategory>("knowledge");
  const [tags, setTags] = useState<string>("");
  const [filterText, setFilterText] = useState<string>("");

  // Semantische KI-Suche
  const [askQuery, setAskQuery] = useState<string>("");
  const [askAnswer, setAskAnswer] = useState<string>("");
  const [asking, setAsking] = useState<boolean>(false);
  const [saving, setSaving] = useState<boolean>(false);

  const loadMemoryData = useCallback(async () => {
    try {
      const [list, g] = await Promise.all([
        api.listMemoryItems(),
        api.getKnowledgeGraph(),
      ]);
      setItems(list);
      setGraph(g);
    } catch {
      // ignore offline
    }
  }, []);

  useEffect(() => {
    void loadMemoryData();
  }, [loadMemoryData]);

  const handleCreateItem = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !content.trim()) return;
    setSaving(true);
    try {
      await api.createMemoryItem({
        title: title.trim(),
        content: content.trim(),
        category,
        tags: tags.trim(),
      });
      setTitle("");
      setContent("");
      setTags("");
      await loadMemoryData();
    } finally {
      setSaving(false);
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

  // Konzentrisches / Radiales SVG-Layout für den interaktiven Knowledge Graph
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

  const filteredItems = useMemo(() => {
    const q = filterText.trim().toLowerCase();
    if (!q) return items;
    return items.filter(
      (m) =>
        m.title.toLowerCase().includes(q) ||
        m.content.toLowerCase().includes(q) ||
        m.tags.toLowerCase().includes(q)
    );
  }, [items, filterText]);

  return (
    <div className="flex h-full flex-col bg-slate-50 dark:bg-zinc-950">
      {/* Sub-Tabs oben */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-white px-4 py-2.5 dark:border-zinc-800 dark:bg-zinc-900/80">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setActiveSubSection("default")}
            className={`flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold transition sm:text-sm ${
              activeSubSection === "default"
                ? "bg-indigo-600 text-white"
                : "text-slate-600 hover:bg-slate-100 dark:text-zinc-400 dark:hover:bg-zinc-800"
            }`}
          >
            <Network className="h-4 w-4" />
            <span>Knowledge Graph</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveSubSection("notes")}
            className={`flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold transition sm:text-sm ${
              activeSubSection === "notes"
                ? "bg-indigo-600 text-white"
                : "text-slate-600 hover:bg-slate-100 dark:text-zinc-400 dark:hover:bg-zinc-800"
            }`}
          >
            <Database className="h-4 w-4" />
            <span>Fakten & Notizen ({items.length})</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveSubSection("search")}
            className={`flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold transition sm:text-sm ${
              activeSubSection === "search"
                ? "bg-indigo-600 text-white"
                : "text-slate-600 hover:bg-slate-100 dark:text-zinc-400 dark:hover:bg-zinc-800"
            }`}
          >
            <Search className="h-4 w-4" />
            <span>Semantische KI-Suche</span>
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-4 sm:p-6">
        <div className="mx-auto max-w-5xl space-y-6 pb-10">
          {/* 1. INTERAKTIVER KNOWLEDGE GRAPH */}
          {activeSubSection !== "notes" && activeSubSection !== "search" && (
            <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-zinc-800 dark:bg-zinc-900">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-base font-bold text-slate-900 dark:text-zinc-100">
                    Atlas Personal Knowledge Graph
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-zinc-400">
                    Verknüpft deine Studienfächer, Klausuren und gespeicherten Fakten (tippe auf einen Knoten für Details)
                  </p>
                </div>
              </div>

              <div className="overflow-hidden rounded-xl border border-slate-200 bg-slate-950">
                <svg viewBox="0 0 800 420" className="h-[340px] w-full select-none sm:h-[400px]">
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

          {/* 2. SEMANTISCHE KI-SUCHE */}
          {activeSubSection === "search" && (
            <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-zinc-800 dark:bg-zinc-900">
              <h2 className="text-base font-bold text-slate-900 dark:text-zinc-100">
                Semantische Suche im Langzeit-Gedächtnis & Skript-Archiv
              </h2>
              <form onSubmit={(e) => void handleAskBrain(e)} className="mt-3 flex gap-2">
                <input
                  type="text"
                  value={askQuery}
                  onChange={(e) => setAskQuery(e.target.value)}
                  placeholder="Frage dein Second Brain (z. B. ‚Welche Schwerpunkte habe ich mir für Thermodynamik gemerkt?‘)"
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

          {/* 3. FAKTEN & NOTIZEN VERWALTUNG (IMMER VERFÜGBAR UNTER GRAPH & NOTES) */}
          {activeSubSection !== "search" && (
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
              <form
                onSubmit={(e) => void handleCreateItem(e)}
                className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm dark:border-zinc-800 dark:bg-zinc-900"
              >
                <div className="flex items-center gap-2">
                  <Brain className="h-4 w-4 text-indigo-500" />
                  <h3 className="text-sm font-bold text-slate-900 dark:text-zinc-100">
                    Neuen Fakt ins Gedächtnis speichern
                  </h3>
                </div>
                <p className="mt-1 text-[11px] text-slate-500 dark:text-zinc-400">
                  Wird automatisch von Atlas im Voice-Agent & Tages-Briefing berücksichtigt.
                </p>

                <div className="mt-3 space-y-2.5">
                  <input
                    type="text"
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="Titel / Konzept"
                    className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs outline-none focus:border-indigo-500 dark:border-zinc-700 dark:bg-zinc-800"
                  />
                  <select
                    value={category}
                    onChange={(e) => setCategory(e.target.value as MemoryCategory)}
                    className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs outline-none focus:border-indigo-500 dark:border-zinc-700 dark:bg-zinc-800"
                  >
                    {(Object.keys(CATEGORY_LABELS) as MemoryCategory[]).map((k) => (
                      <option key={k} value={k}>
                        {CATEGORY_LABELS[k]}
                      </option>
                    ))}
                  </select>
                  <input
                    type="text"
                    value={tags}
                    onChange={(e) => setTags(e.target.value)}
                    placeholder="Tags (kommagetrennt, z. B. Studium, Mathe)"
                    className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs outline-none focus:border-indigo-500 dark:border-zinc-700 dark:bg-zinc-800"
                  />
                  <textarea
                    rows={3}
                    value={content}
                    onChange={(e) => setContent(e.target.value)}
                    placeholder="Fakt, Merksatz, Projekt-Info oder persönliche Präferenz…"
                    className="w-full rounded-xl border border-slate-200 bg-slate-50 p-2.5 text-xs outline-none focus:border-indigo-500 dark:border-zinc-700 dark:bg-zinc-800"
                  />
                  <button
                    type="submit"
                    disabled={!title.trim() || !content.trim() || saving}
                    className="flex w-full items-center justify-center gap-1.5 rounded-xl bg-indigo-600 py-2 text-xs font-semibold text-white hover:bg-indigo-500 disabled:opacity-50"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>Im Gedächtnis verankern</span>
                  </button>
                </div>
              </form>

              <div className="space-y-3 lg:col-span-2">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-sm font-bold text-slate-900 dark:text-zinc-100">
                    Gespeicherte Gedächtnis-Einträge ({filteredItems.length})
                  </h3>
                  <input
                    type="text"
                    value={filterText}
                    onChange={(e) => setFilterText(e.target.value)}
                    placeholder="Einträge filtern…"
                    className="rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs outline-none focus:border-indigo-500 dark:border-zinc-800 dark:bg-zinc-900"
                  />
                </div>

                {filteredItems.length === 0 ? (
                  <div className="rounded-2xl border border-dashed border-slate-300 bg-white/50 p-8 text-center text-xs text-slate-400 dark:border-zinc-800 dark:bg-zinc-900/40">
                    Noch keine Einträge im Langzeit-Gedächtnis. Speichere links Fakten oder bitte Atlas im Voice-Modus („Atlas, merk dir…“).
                  </div>
                ) : (
                  filteredItems.map((m) => (
                    <div
                      key={m.id}
                      className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm dark:border-zinc-800 dark:bg-zinc-900"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="rounded-md bg-indigo-500/10 px-2 py-0.5 text-[10px] font-semibold text-indigo-600 dark:text-indigo-400">
                              {CATEGORY_LABELS[m.category] || m.category}
                            </span>
                            {m.tags && (
                              <span className="text-[11px] text-slate-400">#{m.tags}</span>
                            )}
                          </div>
                          <h4 className="mt-1 text-sm font-bold text-slate-900 dark:text-zinc-100">
                            {m.title}
                          </h4>
                        </div>

                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={async () => {
                              await api.updateMemoryItem(m.id, { pinned: !m.pinned });
                              await loadMemoryData();
                            }}
                            className={`rounded-lg p-1.5 ${
                              m.pinned
                                ? "text-amber-500"
                                : "text-slate-400 hover:text-slate-700 dark:hover:text-zinc-200"
                            }`}
                            title="Anpinnen"
                          >
                            <Pin className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={async () => {
                              await api.deleteMemoryItem(m.id);
                              await loadMemoryData();
                            }}
                            className="rounded-lg p-1.5 text-slate-400 hover:text-rose-500"
                            title="Löschen"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                      <p className="mt-1.5 whitespace-pre-wrap text-xs leading-relaxed text-slate-600 dark:text-zinc-300">
                        {m.content}
                      </p>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
