import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  BookOpen,
  Calendar,
  Check,
  CheckCircle2,
  Clock,
  Cloud,
  Edit3,
  FileText,
  GraduationCap,
  HelpCircle,
  Layers,
  Loader2,
  Mic,
  MoreVertical,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Square,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { useApp } from "../../context/AppContext";
import { ApiError, api } from "../../services/api";
import type {
  DailyQuizStats,
  ExamSubmission,
  FormulaItem,
  LectureSession,
  StudyCourse,
  StudyExam,
} from "../../types";
import { KatexFormula, RichContent } from "../common/RichContent";

interface BrowserSpeechRecognition {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((ev: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: (() => void) | null;
  start: () => void;
  stop: () => void;
}

export const StudyTab: React.FC = () => {
  const { activeSubSection, setActiveSubSection, refreshStatus } = useApp();

  // Aktiver Sub-Tab ("default" = Vorlesungen & Skript-KI | "exams" = Klausur-Tracker | "formulas" = Formeln & Quiz)
  const section =
    activeSubSection === "exams" || activeSubSection === "formulas"
      ? activeSubSection
      : "default";

  const [courses, setCourses] = useState<StudyCourse[]>([]);
  const [selectedCourseId, setSelectedCourseId] = useState<string>("");
  const [sessions, setSessions] = useState<LectureSession[]>([]);
  const [exams, setExams] = useState<StudyExam[]>([]);
  const [submissions, setSubmissions] = useState<ExamSubmission[]>([]);
  const [formulas, setFormulas] = useState<FormulaItem[]>([]);
  const [quizStats, setQuizStats] = useState<DailyQuizStats | null>(null);

  const [banner, setBanner] = useState<{ type: "ok" | "err"; text: string } | null>(null);
  const [busyAction, setBusyAction] = useState<string>("");

  // Kurs anlegen & bearbeiten/löschen (⋮-Menü)
  const [newCourseName, setNewCourseName] = useState<string>("");
  const [newCourseSemester, setNewCourseSemester] = useState<string>("");
  const [courseMenuOpen, setCourseMenuOpen] = useState<boolean>(false);
  const [openRowMenuCourseId, setOpenRowMenuCourseId] = useState<string | null>(null);
  const [editingCourse, setEditingCourse] = useState<boolean>(false);
  const [editCourseName, setEditCourseName] = useState<string>("");
  const [editCourseSemester, setEditCourseSemester] = useState<string>("");

  // Vorlesung aufnehmen / hochladen State
  const [sessionCourseId, setSessionCourseId] = useState<string>("");
  const [sessionTitle, setSessionTitle] = useState<string>("");
  const [sessionTranscript, setSessionTranscript] = useState<string>("");
  const [sessionNotes, setSessionNotes] = useState<string>("");
  const [sessionAudioFile, setSessionAudioFile] = useState<File | null>(null);
  const [sessionPdfFile, setSessionPdfFile] = useState<File | null>(null);
  const [isRecordingAudio, setIsRecordingAudio] = useState<boolean>(false);
  const [recordedBlob, setRecordedBlob] = useState<Blob | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const speechRecRef = useRef<BrowserSpeechRecognition | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);

  // Klausur-Tracker State
  const [examSubject, setExamSubject] = useState<string>("");
  const [examDate, setExamDate] = useState<string>("");
  const [examTime, setExamTime] = useState<string>("09:00");
  const [examRoom, setExamRoom] = useState<string>("");
  const [examTargetGrade, setExamTargetGrade] = useState<string>("1.7");
  const [examTopics, setExamTopics] = useState<string>("");
  const [selectedExamId, setSelectedExamId] = useState<string>("");
  const [mockScope, setMockScope] = useState<"full_script" | "status_quo">("full_script");

  // Handschriftliche S-Pen Lösung Upload
  const [subTitle, setSubTitle] = useState<string>("");
  const [subTaskContext, setSubTaskContext] = useState<string>("");
  const [subFile, setSubFile] = useState<File | null>(null);

  // Formeln & Quiz State
  const [formulaSearch, setFormulaSearch] = useState<string>("");
  const [manualFormulaTitle, setManualFormulaTitle] = useState<string>("");
  const [manualFormulaLatex, setManualFormulaLatex] = useState<string>("");
  const [manualFormulaTip, setManualFormulaTip] = useState<string>("");
  const [quizIndex, setQuizIndex] = useState<number>(0);
  const [quizUserAnswer, setQuizUserAnswer] = useState<string>("");
  const [quizShowHint, setQuizShowHint] = useState<boolean>(false);
  const [quizShowSolution, setQuizShowSolution] = useState<boolean>(false);
  const [quizAiFeedback, setQuizAiFeedback] = useState<{
    feedback: string;
    suggested_quality: number;
  } | null>(null);

  const notify = (type: "ok" | "err", text: string) => {
    setBanner({ type, text });
    window.setTimeout(() => {
      setBanner((prev) => (prev?.text === text ? null : prev));
    }, 5500);
  };

  const loadAllStudyData = useCallback(async () => {
    try {
      const [cList, eList, sList, fList, qStats] = await Promise.all([
        api.listCourses(),
        api.listExams(),
        api.listSubmissions(),
        api.listFormulas(),
        api.getDailyQuiz(),
      ]);
      setCourses(cList);
      setExams(eList);
      setSubmissions(sList);
      setFormulas(fList);
      setQuizStats(qStats);

      if (cList.length > 0) {
        setSelectedCourseId((prev) =>
          prev && cList.some((c) => c.id === prev) ? prev : cList[0].id
        );
      }
      if (eList.length > 0) {
        setSelectedExamId((prev) =>
          prev && eList.some((e) => e.id === prev) ? prev : eList[0].id
        );
      }
    } catch {
      // ignore offline
    }
  }, []);

  useEffect(() => {
    void loadAllStudyData();
  }, [loadAllStudyData]);

  useEffect(() => {
    if (!selectedCourseId) {
      setSessions([]);
      return;
    }
    setSessionCourseId(selectedCourseId);
    api
      .listCourseSessions(selectedCourseId)
      .then((list) => setSessions(list))
      .catch(() => setSessions([]));
  }, [selectedCourseId]);

  const activeCourse = useMemo(
    () => courses.find((c) => c.id === selectedCourseId) || null,
    [courses, selectedCourseId]
  );

  const activeExam = useMemo(
    () => exams.find((e) => e.id === selectedExamId) || exams[0] || null,
    [exams, selectedExamId]
  );

  // ==================== KURS & SKRIPT HANDLER ====================
  const handleCreateCourse = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newCourseName.trim()) return;
    setBusyAction("create-course");
    try {
      const created = await api.createCourse({
        name: newCourseName.trim(),
        semester: newCourseSemester.trim(),
      });
      setNewCourseName("");
      setNewCourseSemester("");
      await loadAllStudyData();
      setSelectedCourseId(created.id);
      notify(
        "ok",
        `Kurs „${created.name}“ angelegt${
          created.drive_folder_id ? " & Google-Drive-Ordner Uni/" + created.name + " erstellt" : ""
        }.`
      );
    } catch (err) {
      notify("err", err instanceof ApiError ? err.message : "Kurs konnte nicht angelegt werden.");
    } finally {
      setBusyAction("");
    }
  };

  const handleRenameCourse = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeCourse || !editCourseName.trim()) return;
    setBusyAction("rename-course");
    try {
      await api.updateCourse(activeCourse.id, {
        name: editCourseName.trim(),
        semester: editCourseSemester.trim(),
      });
      setEditingCourse(false);
      await loadAllStudyData();
      notify("ok", `Fach in „${editCourseName.trim()}“ umbenannt.`);
    } catch (err) {
      notify("err", err instanceof ApiError ? err.message : "Umbenennen fehlgeschlagen.");
    } finally {
      setBusyAction("");
    }
  };

  const handleDeleteCourseById = async (course: StudyCourse) => {
    if (!window.confirm(`Fach „${course.name}“ inklusive aller Vorlesungen wirklich löschen?`)) {
      return;
    }
    setCourseMenuOpen(false);
    setOpenRowMenuCourseId(null);
    setBusyAction("delete-course");
    try {
      await api.deleteCourse(course.id);
      if (selectedCourseId === course.id) {
        setSelectedCourseId("");
      }
      await loadAllStudyData();
      notify("ok", `Fach „${course.name}“ gelöscht.`);
    } catch (err) {
      notify("err", err instanceof ApiError ? err.message : "Löschen fehlgeschlagen.");
    } finally {
      setBusyAction("");
    }
  };

  const handleDeleteActiveCourse = async () => {
    if (!activeCourse) return;
    await handleDeleteCourseById(activeCourse);
  };

  const handleUploadScript = async (file: File) => {
    if (!activeCourse) return;
    setBusyAction("upload-script");
    try {
      const updated = await api.uploadCourseScript(activeCourse.id, file);
      await loadAllStudyData();
      notify(
        "ok",
        `Kursskript „${updated.script_filename}“ (${updated.script_page_count} Seiten) gespeichert & indexiert.`
      );
    } catch (err) {
      notify("err", err instanceof ApiError ? err.message : "Skript-Upload fehlgeschlagen.");
    } finally {
      setBusyAction("");
    }
  };

  // ==================== LIVE AUDIO & BROWSER-TRANSKRIPTION ====================
  const handleToggleLiveRecording = async () => {
    if (isRecordingAudio) {
      mediaRecorderRef.current?.stop();
      speechRecRef.current?.stop();
      setIsRecordingAudio(false);
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      audioChunksRef.current = [];
      const recorder = new MediaRecorder(stream);
      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) audioChunksRef.current.push(ev.data);
      };
      recorder.onstop = () => {
        const blob = new Blob(audioChunksRef.current, {
          type: recorder.mimeType || "audio/webm",
        });
        setRecordedBlob(blob);
        stream.getTracks().forEach((t) => t.stop());
      };
      recorder.start(2000);
      mediaRecorderRef.current = recorder;

      // Optionale Live-Browser-Transkription parallel starten (Web Speech API)
      const SpeechCtor =
        (window as unknown as { SpeechRecognition?: new () => BrowserSpeechRecognition })
          .SpeechRecognition ||
        (window as unknown as { webkitSpeechRecognition?: new () => BrowserSpeechRecognition })
          .webkitSpeechRecognition;

      if (SpeechCtor) {
        const rec = new SpeechCtor();
        rec.lang = "de-DE";
        rec.continuous = true;
        rec.interimResults = false;
        rec.onresult = (ev) => {
          const chunks: string[] = [];
          for (let i = 0; i < ev.results.length; i++) {
            const txt = ev.results[i]?.[0]?.transcript;
            if (txt) chunks.push(txt.trim());
          }
          if (chunks.length > 0) {
            setSessionTranscript(chunks.join(" "));
          }
        };
        rec.onerror = () => undefined;
        try {
          rec.start();
          speechRecRef.current = rec;
        } catch {
          // ignore
        }
      }

      setRecordedBlob(null);
      setIsRecordingAudio(true);
    } catch {
      notify("err", "Mikrofon-Zugriff wurde verweigert oder ist nicht verfügbar.");
    }
  };

  const handleSubmitLectureSession = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetCourseId = sessionCourseId || activeCourse?.id || "";
    if (!targetCourseId) return;
    const audioPayload = sessionAudioFile || recordedBlob;
    if (!audioPayload && !sessionPdfFile && !sessionTranscript.trim() && !sessionNotes.trim()) {
      notify(
        "err",
        "Bitte lade ein Audio/PDF hoch, starte eine Aufnahme oder gib ein Transkript ein."
      );
      return;
    }

    setBusyAction("analyze-session");
    try {
      await api.createCourseSession(targetCourseId, {
        title:
          sessionTitle.trim() ||
          `Vorlesung vom ${new Date().toLocaleDateString("de-DE")}`,
        transcript: sessionTranscript,
        notes: sessionNotes,
        audio_file: audioPayload,
        audio_filename: sessionAudioFile?.name || "live_vorlesung.webm",
        pdf_file: sessionPdfFile,
      });
      setSessionTitle("");
      setSessionTranscript("");
      setSessionNotes("");
      setSessionAudioFile(null);
      setSessionPdfFile(null);
      setRecordedBlob(null);
      setSelectedCourseId(targetCourseId);
      const [updatedSessions] = await Promise.all([
        api.listCourseSessions(targetCourseId),
        loadAllStudyData(),
        refreshStatus(),
      ]);
      setSessions(updatedSessions);
      notify("ok", "Vorlesung durch Atlas zusammengefasst und mit dem Kursskript abgeglichen!");
    } catch (err) {
      notify("err", err instanceof ApiError ? err.message : "Vorlesungs-Analyse fehlgeschlagen.");
    } finally {
      setBusyAction("");
    }
  };

  // ==================== KLAUSUREN & S-PEN KORREKTUR HANDLER ====================
  const handleCreateExam = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!examSubject.trim() || !examDate) return;
    setBusyAction("create-exam");
    try {
      const created = await api.createExam({
        course_id: selectedCourseId || null,
        subject: examSubject.trim(),
        exam_date: examDate,
        exam_time: examTime,
        room: examRoom,
        target_grade: examTargetGrade,
        topics: examTopics,
        add_to_calendar: true,
      });
      setExamSubject("");
      setExamTopics("");
      setExamRoom("");
      await Promise.all([loadAllStudyData(), refreshStatus()]);
      setSelectedExamId(created.id);
      notify("ok", `Klausur „${created.subject}“ gespeichert & im Kalender eingetragen.`);
    } catch (err) {
      notify("err", err instanceof ApiError ? err.message : "Klausur konnte nicht angelegt werden.");
    } finally {
      setBusyAction("");
    }
  };

  const handleGenerateStudyPlan = async (examId: string) => {
    setBusyAction(`plan-${examId}`);
    try {
      await api.generateExamStudyPlan(examId);
      await Promise.all([loadAllStudyData(), refreshStatus()]);
      notify("ok", "KI-Lernplan erfolgreich generiert!");
    } catch (err) {
      notify("err", err instanceof ApiError ? err.message : "Lernplan-Generierung fehlgeschlagen.");
    } finally {
      setBusyAction("");
    }
  };

  const handleGenerateMockExam = async (examId: string) => {
    setBusyAction(`mock-${examId}`);
    try {
      await api.generateMockExam(examId, mockScope, "standard");
      await Promise.all([loadAllStudyData(), refreshStatus()]);
      notify("ok", "90-Minuten-Probeklausur inkl. Musterlösung erfolgreich erstellt!");
    } catch (err) {
      notify(
        "err",
        err instanceof ApiError ? err.message : "Probeklausur konnte nicht generiert werden."
      );
    } finally {
      setBusyAction("");
    }
  };

  const handleUploadHandwrittenSolution = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!subFile) {
      notify("err", "Bitte wähle ein PDF oder Bild deiner handschriftlichen Lösung aus.");
      return;
    }
    setBusyAction("grade-submission");
    try {
      await api.uploadHandwrittenSubmission({
        title: subTitle.trim() || subFile.name,
        file: subFile,
        exam_id: activeExam?.id,
        course_id: selectedCourseId || undefined,
        task_context: subTaskContext,
      });
      setSubTitle("");
      setSubTaskContext("");
      setSubFile(null);
      await Promise.all([loadAllStudyData(), refreshStatus()]);
      notify("ok", "Handschriftliche Lösung Schritt für Schritt durch Atlas korrigiert!");
    } catch (err) {
      notify("err", err instanceof ApiError ? err.message : "KI-Korrektur fehlgeschlagen.");
    } finally {
      setBusyAction("");
    }
  };

  // ==================== FORMELN & SPACED-REPETITION QUIZ HANDLER ====================
  const handleExtractFormulas = async () => {
    if (!activeCourse) return;
    setBusyAction("extract-formulas");
    try {
      await api.extractCourseFormulas(activeCourse.id);
      await Promise.all([loadAllStudyData(), refreshStatus()]);
      notify("ok", `Formeln & Einheiten aus „${activeCourse.name}“ extrahiert!`);
    } catch (err) {
      notify("err", err instanceof ApiError ? err.message : "Formel-Extraktion fehlgeschlagen.");
    } finally {
      setBusyAction("");
    }
  };

  const handleAddManualFormula = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeCourse || !manualFormulaTitle.trim() || !manualFormulaLatex.trim()) return;
    setBusyAction("manual-formula");
    try {
      await api.createManualFormula({
        course_id: activeCourse.id,
        title: manualFormulaTitle.trim(),
        latex: manualFormulaLatex.trim(),
        exam_tip: manualFormulaTip.trim(),
      });
      setManualFormulaTitle("");
      setManualFormulaLatex("");
      setManualFormulaTip("");
      await loadAllStudyData();
      notify("ok", "Formel zur Formelsammlung hinzugefügt.");
    } catch (err) {
      notify("err", err instanceof ApiError ? err.message : "Formel konnte nicht gespeichert werden.");
    } finally {
      setBusyAction("");
    }
  };

  const handleGenerateQuizCards = async () => {
    if (!activeCourse) return;
    setBusyAction("generate-quiz");
    try {
      await api.generateQuizCards(activeCourse.id, 6);
      await Promise.all([loadAllStudyData(), refreshStatus()]);
      setQuizIndex(0);
      setQuizUserAnswer("");
      setQuizShowSolution(false);
      setQuizAiFeedback(null);
      notify("ok", `6 neue Prüfungsfragen für „${activeCourse.name}“ in den Quiz-Pool aufgenommen!`);
    } catch (err) {
      notify("err", err instanceof ApiError ? err.message : "Quiz-Generierung fehlgeschlagen.");
    } finally {
      setBusyAction("");
    }
  };

  const currentQuizCard = quizStats?.daily_three[quizIndex] || quizStats?.daily_three[0] || null;

  const handleEvaluateQuizAnswer = async () => {
    if (!currentQuizCard || !quizUserAnswer.trim()) return;
    setBusyAction("eval-quiz");
    try {
      const fb = await api.evaluateQuizAnswer(currentQuizCard.id, quizUserAnswer.trim());
      setQuizAiFeedback(fb);
      setQuizShowSolution(true);
      await refreshStatus();
    } catch (err) {
      notify("err", err instanceof ApiError ? err.message : "KI-Antwortprüfung fehlgeschlagen.");
    } finally {
      setBusyAction("");
    }
  };

  const handleRateQuizCard = async (quality: number) => {
    if (!currentQuizCard) return;
    setBusyAction("rate-quiz");
    try {
      await api.submitQuizReview(currentQuizCard.id, quality);
      setQuizUserAnswer("");
      setQuizShowHint(false);
      setQuizShowSolution(false);
      setQuizAiFeedback(null);
      setQuizIndex(0);
      await loadAllStudyData();
    } catch (err) {
      notify("err", err instanceof ApiError ? err.message : "Bewertung fehlgeschlagen.");
    } finally {
      setBusyAction("");
    }
  };

  const filteredFormulas = useMemo(() => {
    const q = formulaSearch.trim().toLowerCase();
    return formulas.filter((f) => {
      if (selectedCourseId && f.course_id !== selectedCourseId) return false;
      if (!q) return true;
      return (
        f.title.toLowerCase().includes(q) ||
        f.category.toLowerCase().includes(q) ||
        f.latex.toLowerCase().includes(q)
      );
    });
  }, [formulas, formulaSearch, selectedCourseId]);

  return (
    <div className="flex h-full flex-col bg-slate-50 dark:bg-zinc-950">
      {/* Obere Studium-Subnavigation + Kurs-Auswahl */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-white px-4 py-2.5 dark:border-zinc-800 dark:bg-zinc-900/80">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setActiveSubSection("default")}
            className={`flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold transition sm:text-sm ${
              section === "default"
                ? "bg-indigo-600 text-white shadow-sm"
                : "text-slate-600 hover:bg-slate-100 dark:text-zinc-400 dark:hover:bg-zinc-800"
            }`}
          >
            <BookOpen className="h-4 w-4" />
            <span>Vorlesungen & Skript-KI</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveSubSection("exams")}
            className={`flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold transition sm:text-sm ${
              section === "exams"
                ? "bg-indigo-600 text-white shadow-sm"
                : "text-slate-600 hover:bg-slate-100 dark:text-zinc-400 dark:hover:bg-zinc-800"
            }`}
          >
            <Layers className="h-4 w-4" />
            <span>Klausur-Tracker & S-Pen</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveSubSection("formulas")}
            className={`flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold transition sm:text-sm ${
              section === "formulas"
                ? "bg-indigo-600 text-white shadow-sm"
                : "text-slate-600 hover:bg-slate-100 dark:text-zinc-400 dark:hover:bg-zinc-800"
            }`}
          >
            <Sparkles className="h-4 w-4" />
            <span>Formelsammlung & Quiz</span>
            {quizStats && quizStats.due_today_count > 0 && (
              <span className="rounded-full bg-amber-500 px-1.5 py-0.2 text-[10px] font-bold text-white">
                {quizStats.due_today_count}
              </span>
            )}
          </button>
        </div>

        {/* Aktiver Studienkurs + Drei-Punkte-Menü (⋮) zum Bearbeiten & Löschen */}
        <div className="relative flex items-center gap-2">
          <GraduationCap className="hidden h-4 w-4 text-indigo-500 sm:inline" />
          <select
            value={selectedCourseId}
            onChange={(e) => {
              setSelectedCourseId(e.target.value);
              setCourseMenuOpen(false);
              setEditingCourse(false);
            }}
            className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-800 outline-none focus:border-indigo-500 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100"
          >
            {courses.length === 0 ? (
              <option value="">Noch kein Kurs angelegt</option>
            ) : (
              courses.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}{" "}
                  {c.script_page_count ? `(S. ${c.status_quo_page}/${c.script_page_count})` : ""}
                </option>
              ))
            )}
          </select>

          {activeCourse && (
            <div className="relative">
              <button
                type="button"
                onClick={() => setCourseMenuOpen((v) => !v)}
                title="Fach bearbeiten oder löschen"
                className="flex h-8 w-8 items-center justify-center rounded-xl border border-slate-200 bg-slate-50 text-slate-600 transition hover:bg-slate-100 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-700"
              >
                <MoreVertical className="h-4 w-4" />
              </button>

              {courseMenuOpen && (
                <div className="absolute right-0 top-10 z-40 w-48 rounded-xl border border-slate-200 bg-white p-1.5 shadow-xl dark:border-zinc-700 dark:bg-zinc-900">
                  <button
                    type="button"
                    onClick={() => {
                      setEditCourseName(activeCourse.name);
                      setEditCourseSemester(activeCourse.semester || "");
                      setEditingCourse(true);
                      setCourseMenuOpen(false);
                    }}
                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs font-medium text-slate-700 hover:bg-slate-100 dark:text-zinc-200 dark:hover:bg-zinc-800"
                  >
                    <Edit3 className="h-3.5 w-3.5 text-indigo-500" />
                    <span>Fach umbenennen</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDeleteActiveCourse()}
                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs font-medium text-rose-600 hover:bg-rose-500/10 dark:text-rose-400"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    <span>Fach löschen</span>
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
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
        <div className="mx-auto max-w-6xl space-y-6 pb-10">
          {/* ===================================================================== */}
          {/* 1. VORLESUNGEN & SKRIPT-KI                                           */}
          {/* ===================================================================== */}
          {section === "default" && (
            <>
              {/* Kurs neu anlegen + Aktives Kursskript */}
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
                <form
                  onSubmit={(e) => void handleCreateCourse(e)}
                  className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm dark:border-zinc-800 dark:bg-zinc-900"
                >
                  <h2 className="text-sm font-bold text-slate-900 dark:text-zinc-100">
                    Neues Studienmodul / Fach
                  </h2>
                  <div className="mt-3 space-y-2.5">
                    <input
                      type="text"
                      value={newCourseName}
                      onChange={(e) => setNewCourseName(e.target.value)}
                      placeholder="z. B. Thermodynamik, Elektrotechnik…"
                      className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 outline-none focus:border-indigo-500 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100"
                    />
                    <div className="flex gap-2">
                      <input
                        type="text"
                        value={newCourseSemester}
                        onChange={(e) => setNewCourseSemester(e.target.value)}
                        placeholder="Semester (z. B. WS 26/27)"
                        className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 outline-none focus:border-indigo-500 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100"
                      />
                      <button
                        type="submit"
                        disabled={!newCourseName.trim() || busyAction === "create-course"}
                        className="flex shrink-0 items-center gap-1 rounded-xl bg-indigo-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-indigo-500 disabled:opacity-50"
                      >
                        <Plus className="h-3.5 w-3.5" />
                        <span>Anlegen</span>
                      </button>
                    </div>
                  </div>
                </form>

                {/* Kursskript-Upload & Status Quo */}
                <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm lg:col-span-2 dark:border-zinc-800 dark:bg-zinc-900">
                  {activeCourse ? (
                    <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <h2 className="truncate text-base font-bold text-slate-900 dark:text-zinc-100">
                            {activeCourse.name}
                          </h2>
                          {activeCourse.semester && (
                            <span className="rounded-md bg-indigo-500/10 px-2 py-0.5 text-[11px] font-semibold text-indigo-600 dark:text-indigo-400">
                              {activeCourse.semester}
                            </span>
                          )}
                          {(activeCourse.drive_scripts_folder_id || activeCourse.drive_folder_id) && (
                            <span className="inline-flex items-center gap-1 rounded-md bg-emerald-500/15 px-2 py-0.5 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
                              <Cloud className="h-3 w-3" />
                              Drive: Uni/Skripte & Vorlesungen/{activeCourse.name}
                            </span>
                          )}
                        </div>
                        {editingCourse && (
                          <form
                            onSubmit={(e) => void handleRenameCourse(e)}
                            className="mt-2 flex flex-wrap items-center gap-2"
                          >
                            <input
                              type="text"
                              value={editCourseName}
                              onChange={(e) => setEditCourseName(e.target.value)}
                              className="rounded-lg border border-indigo-400 bg-slate-50 px-2.5 py-1 text-xs font-semibold outline-none dark:bg-zinc-800"
                            />
                            <input
                              type="text"
                              value={editCourseSemester}
                              onChange={(e) => setEditCourseSemester(e.target.value)}
                              placeholder="Semester"
                              className="w-28 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs outline-none dark:border-zinc-700 dark:bg-zinc-800"
                            />
                            <button
                              type="submit"
                              className="flex items-center gap-1 rounded-lg bg-indigo-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-indigo-500"
                            >
                              <Check className="h-3.5 w-3.5" />
                              <span>Speichern</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingCourse(false)}
                              className="rounded-lg border border-slate-200 p-1 text-slate-500 dark:border-zinc-700"
                            >
                              <X className="h-3.5 w-3.5" />
                            </button>
                          </form>
                        )}
                        <p className="mt-1 text-xs text-slate-500 dark:text-zinc-400">
                          {activeCourse.script_filename ? (
                            <>
                              Skript: <strong>{activeCourse.script_filename}</strong> ·{" "}
                              Fortschritt (Status Quo):{" "}
                              <strong>
                                Seite {activeCourse.status_quo_page} von{" "}
                                {activeCourse.script_page_count}
                              </strong>
                            </>
                          ) : (
                            "Noch kein Kursskript-PDF hochgeladen. Lade das Modul-Skript für den automatischen KI-Seitenabgleich hoch."
                          )}
                        </p>

                        {activeCourse.script_page_count > 0 && (
                          <div className="mt-2.5 h-2 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-zinc-800">
                            <div
                              className="h-full rounded-full bg-indigo-600 transition-all"
                              style={{
                                width: `${Math.min(
                                  100,
                                  Math.round(
                                    (activeCourse.status_quo_page /
                                      activeCourse.script_page_count) *
                                      100
                                  )
                                )}%`,
                              }}
                            />
                          </div>
                        )}
                      </div>

                      <label className="flex shrink-0 cursor-pointer items-center gap-1.5 rounded-xl border border-indigo-500/40 bg-indigo-500/10 px-3.5 py-2.5 text-xs font-semibold text-indigo-700 transition hover:bg-indigo-500/20 dark:text-indigo-300">
                        {busyAction === "upload-script" ? (
                          <Loader2 className="h-4 w-4 animate-spin" />
                        ) : (
                          <Upload className="h-4 w-4" />
                        )}
                        <span>
                          {activeCourse.script_filename ? "Skript ersetzen" : "Skript-PDF hochladen"}
                        </span>
                        <input
                          type="file"
                          accept=".pdf,application/pdf"
                          className="hidden"
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            if (f) void handleUploadScript(f);
                            e.target.value = "";
                          }}
                        />
                      </label>
                    </div>
                  ) : (
                    <p className="py-4 text-center text-xs text-slate-400">
                      Lege links zuerst dein erstes Studienfach an (oder synchronisiere PDFs über Google Drive).
                    </p>
                  )}

                  {/* Übersicht „Meine Fächer“ mit Drei-Punkte-Menü (⋮) bei jedem Fach */}
                  {courses.length > 0 && (
                    <div className="mt-4 border-t border-slate-100 pt-3 dark:border-zinc-800">
                      <div className="mb-2 text-[11px] font-bold uppercase tracking-wider text-slate-400 dark:text-zinc-500">
                        Meine Fächer ({courses.length})
                      </div>
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                        {courses.map((c) => {
                          const isSelected = c.id === selectedCourseId;
                          return (
                            <div
                              key={c.id}
                              onClick={() => {
                                setSelectedCourseId(c.id);
                                setOpenRowMenuCourseId(null);
                              }}
                              className={`relative flex cursor-pointer items-center justify-between gap-2 rounded-xl border px-3 py-2 text-xs transition ${
                                isSelected
                                  ? "border-indigo-500 bg-indigo-50/50 dark:border-indigo-500/70 dark:bg-indigo-500/10"
                                  : "border-slate-200 bg-slate-50/60 hover:border-slate-300 dark:border-zinc-800 dark:bg-zinc-950/50"
                              }`}
                            >
                              <div className="min-w-0">
                                <div className="truncate font-semibold text-slate-800 dark:text-zinc-100">
                                  {c.name}
                                </div>
                                <div className="text-[11px] text-slate-400">
                                  {c.semester || "Aktuelles Semester"}
                                  {c.drive_scripts_folder_id ? " · Drive ✓" : ""}
                                </div>
                              </div>

                              <div
                                className="relative shrink-0"
                                onClick={(e) => e.stopPropagation()}
                              >
                                <button
                                  type="button"
                                  onClick={() =>
                                    setOpenRowMenuCourseId((prev) =>
                                      prev === c.id ? null : c.id
                                    )
                                  }
                                  title="Fach bearbeiten oder löschen"
                                  className="flex h-7 w-7 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-200/70 hover:text-slate-900 dark:text-zinc-400 dark:hover:bg-zinc-800"
                                >
                                  <MoreVertical className="h-4 w-4" />
                                </button>

                                {openRowMenuCourseId === c.id && (
                                  <div className="absolute right-0 top-8 z-40 w-44 rounded-xl border border-slate-200 bg-white p-1 shadow-xl dark:border-zinc-700 dark:bg-zinc-900">
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setSelectedCourseId(c.id);
                                        setEditCourseName(c.name);
                                        setEditCourseSemester(c.semester || "");
                                        setEditingCourse(true);
                                        setOpenRowMenuCourseId(null);
                                      }}
                                      className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs font-medium text-slate-700 hover:bg-slate-100 dark:text-zinc-200 dark:hover:bg-zinc-800"
                                    >
                                      <Edit3 className="h-3.5 w-3.5 text-indigo-500" />
                                      <span>Bearbeiten / Umbenennen</span>
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => void handleDeleteCourseById(c)}
                                      className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs font-medium text-rose-600 hover:bg-rose-500/10 dark:text-rose-400"
                                    >
                                      <Trash2 className="h-3.5 w-3.5" />
                                      <span>Löschen</span>
                                    </button>
                                  </div>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              </div>

              {/* Vorlesungs-Aufnahme / Audio- & PDF-Upload + KI-Abgleich */}
              {activeCourse && (
                <form
                  onSubmit={(e) => void handleSubmitLectureSession(e)}
                  className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-zinc-800 dark:bg-zinc-900"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3 dark:border-zinc-800">
                    <div>
                      <h3 className="text-base font-bold text-slate-900 dark:text-zinc-100">
                        Neue Vorlesung erfassen & mit Skript abgleichen
                      </h3>
                      <p className="text-xs text-slate-500 dark:text-zinc-400">
                        Audio-Upload / Live-Hörsaal-Mitschnitt oder Vorlesungs-PDF – Atlas erstellt Zusammenfassung & Skript-Abgleich
                      </p>
                    </div>

                    <button
                      type="button"
                      onClick={() => void handleToggleLiveRecording()}
                      className={`flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold text-white shadow-sm transition ${
                        isRecordingAudio
                          ? "animate-pulse bg-rose-600 hover:bg-rose-500"
                          : "bg-emerald-600 hover:bg-emerald-500"
                      }`}
                    >
                      {isRecordingAudio ? (
                        <>
                          <Square className="h-3.5 w-3.5" />
                          <span>Aufnahme stoppen</span>
                        </>
                      ) : (
                        <>
                          <Mic className="h-3.5 w-3.5" />
                          <span>Live-Aufnahme & Transkription</span>
                        </>
                      )}
                    </button>
                  </div>

                  <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-4">
                    <div>
                      <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-zinc-300">
                        Fach zuordnen
                      </label>
                      <select
                        value={sessionCourseId || activeCourse.id}
                        onChange={(e) => setSessionCourseId(e.target.value)}
                        className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-900 outline-none focus:border-indigo-500 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100"
                      >
                        {courses.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-zinc-300">
                        Vorlesungstitel
                      </label>
                      <input
                        type="text"
                        value={sessionTitle}
                        onChange={(e) => setSessionTitle(e.target.value)}
                        placeholder="z. B. Vorlesung 5: Entropie & Kreisprozesse"
                        className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 outline-none focus:border-indigo-500 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100"
                      />
                    </div>

                    <div>
                      <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-zinc-300">
                        Audio-Aufnahme (.mp3, .m4a, .webm, .wav)
                      </label>
                      <input
                        type="file"
                        accept="audio/*"
                        onChange={(e) => setSessionAudioFile(e.target.files?.[0] || null)}
                        className="w-full rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-700 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-300"
                      />
                      {recordedBlob && (
                        <p className="mt-1 text-[11px] font-semibold text-emerald-600 dark:text-emerald-400">
                          ✓ Live-Audio aufgezeichnet ({(recordedBlob.size / 1024).toFixed(0)} KB)
                        </p>
                      )}
                    </div>

                    <div>
                      <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-zinc-300">
                        Optionales Vorlesungs-PDF / Folien
                      </label>
                      <input
                        type="file"
                        accept=".pdf,application/pdf"
                        onChange={(e) => setSessionPdfFile(e.target.files?.[0] || null)}
                        className="w-full rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-700 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-300"
                      />
                    </div>
                  </div>

                  <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-2">
                    <div>
                      <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-zinc-300">
                        Live-Transkript (wird bei Mikrofon-Aufnahme automatisch befüllt oder manuell ergänzt)
                      </label>
                      <textarea
                        rows={3}
                        value={sessionTranscript}
                        onChange={(e) => setSessionTranscript(e.target.value)}
                        placeholder="Gesprochener Text oder kopiertes Transkript…"
                        className="w-full rounded-xl border border-slate-200 bg-slate-50 p-2.5 text-xs text-slate-900 outline-none focus:border-indigo-500 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-zinc-300">
                        Eigene Hörsaal-Notizen / Hinweise des Dozenten
                      </label>
                      <textarea
                        rows={3}
                        value={sessionNotes}
                        onChange={(e) => setSessionNotes(e.target.value)}
                        placeholder="z. B. ‚Aufgabe 3 auf Folie 34 ist extrem klausurrelevant!‘"
                        className="w-full rounded-xl border border-slate-200 bg-slate-50 p-2.5 text-xs text-slate-900 outline-none focus:border-indigo-500 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100"
                      />
                    </div>
                  </div>

                  <div className="mt-3 flex justify-end">
                    <button
                      type="submit"
                      disabled={busyAction === "analyze-session" || isRecordingAudio}
                      className="flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-xs font-semibold text-white shadow-sm transition hover:bg-indigo-500 disabled:opacity-50"
                    >
                      {busyAction === "analyze-session" ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <Sparkles className="h-4 w-4" />
                      )}
                      <span>KI-Zusammenfassung & Skript-Abgleich starten</span>
                    </button>
                  </div>
                </form>
              )}

              {/* Liste der ausgewerteten Vorlesungssitzungen */}
              {sessions.length > 0 && (
                <div className="space-y-4">
                  <h3 className="text-sm font-bold uppercase tracking-wider text-slate-500 dark:text-zinc-400">
                    Ausgewertete Vorlesungen ({sessions.length})
                  </h3>
                  {sessions.map((s) => (
                    <div
                      key={s.id}
                      className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-zinc-800 dark:bg-zinc-900"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3 dark:border-zinc-800">
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="font-mono text-xs text-slate-400">
                              {s.session_date}
                            </span>
                            <h4 className="text-base font-bold text-slate-900 dark:text-zinc-100">
                              {s.title}
                            </h4>
                            {s.covered_pages && (
                              <span className="rounded-md bg-emerald-500/15 px-2 py-0.5 text-xs font-semibold text-emerald-700 dark:text-emerald-300">
                                Skript {s.covered_pages}
                              </span>
                            )}
                          </div>
                        </div>

                        <button
                          type="button"
                          onClick={async () => {
                            await api.deleteSession(s.id);
                            setSessions((prev) => prev.filter((x) => x.id !== s.id));
                          }}
                          className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-500/10 hover:text-rose-500"
                          title="Sitzung löschen"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>

                      {s.script_alignment && (
                        <div className="mt-3 rounded-xl border border-indigo-500/25 bg-indigo-500/5 p-3.5">
                          <div className="mb-1 text-xs font-bold text-indigo-700 dark:text-indigo-300">
                            Abgleich mit dem Kursskript
                          </div>
                          <RichContent content={s.script_alignment} />
                        </div>
                      )}

                      {s.ai_summary && (
                        <div className="mt-4">
                          <div className="mb-1.5 text-xs font-bold uppercase tracking-wider text-slate-400">
                            KI-Zusammenfassung
                          </div>
                          <RichContent content={s.ai_summary} />
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </>
          )}

          {/* ===================================================================== */}
          {/* 2. LECTUREFLOW & KLAUSUR-TRACKER + S-PEN KORREKTUR                    */}
          {/* ===================================================================== */}
          {section === "exams" && (
            <>
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
                {/* Neue Klausur eintragen */}
                <form
                  onSubmit={(e) => void handleCreateExam(e)}
                  className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm dark:border-zinc-800 dark:bg-zinc-900"
                >
                  <h2 className="text-sm font-bold text-slate-900 dark:text-zinc-100">
                    Klausur-Countdown hinzufügen
                  </h2>
                  <div className="mt-3 space-y-2.5">
                    <input
                      type="text"
                      value={examSubject}
                      onChange={(e) => setExamSubject(e.target.value)}
                      placeholder="Prüfungsfach (z. B. Thermodynamik)"
                      className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 outline-none focus:border-indigo-500 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100"
                    />
                    <div className="grid grid-cols-2 gap-2">
                      <input
                        type="date"
                        value={examDate}
                        onChange={(e) => setExamDate(e.target.value)}
                        className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 outline-none focus:border-indigo-500 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100"
                      />
                      <input
                        type="time"
                        value={examTime}
                        onChange={(e) => setExamTime(e.target.value)}
                        className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 outline-none focus:border-indigo-500 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100"
                      />
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <input
                        type="text"
                        value={examRoom}
                        onChange={(e) => setExamRoom(e.target.value)}
                        placeholder="Raum / Hörsaal"
                        className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 outline-none focus:border-indigo-500 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100"
                      />
                      <input
                        type="text"
                        value={examTargetGrade}
                        onChange={(e) => setExamTargetGrade(e.target.value)}
                        placeholder="Zielnote (1.7)"
                        className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 outline-none focus:border-indigo-500 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100"
                      />
                    </div>
                    <textarea
                      rows={2}
                      value={examTopics}
                      onChange={(e) => setExamTopics(e.target.value)}
                      placeholder="Klausurthemen / zugelassene Hilfsmittel…"
                      className="w-full rounded-xl border border-slate-200 bg-slate-50 p-2.5 text-xs text-slate-900 outline-none focus:border-indigo-500 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100"
                    />
                    <button
                      type="submit"
                      disabled={!examSubject.trim() || !examDate || busyAction === "create-exam"}
                      className="flex w-full items-center justify-center gap-1.5 rounded-xl bg-indigo-600 py-2 text-xs font-semibold text-white hover:bg-indigo-500 disabled:opacity-50"
                    >
                      <Calendar className="h-3.5 w-3.5" />
                      <span>Klausur speichern (+ Kalender)</span>
                    </button>
                  </div>
                </form>

                {/* Klausur-Countdown-Karten */}
                <div className="space-y-3 lg:col-span-2">
                  {exams.length === 0 ? (
                    <div className="flex h-full items-center justify-center rounded-2xl border border-dashed border-slate-300 bg-white/50 p-8 text-center text-xs text-slate-400 dark:border-zinc-800 dark:bg-zinc-900/40">
                      Trage links deine anstehenden Klausuren ein, um Countdowns, KI-Lernpläne und 90-Minuten-Probeklausuren zu generieren.
                    </div>
                  ) : (
                    exams.map((ex) => {
                      const selected = activeExam?.id === ex.id;
                      const urgent = ex.days_remaining >= 0 && ex.days_remaining <= 14;
                      return (
                        <div
                          key={ex.id}
                          onClick={() => setSelectedExamId(ex.id)}
                          className={`cursor-pointer rounded-2xl border bg-white p-4 shadow-sm transition dark:bg-zinc-900 ${
                            selected
                              ? "border-indigo-500 ring-1 ring-indigo-500/40"
                              : "border-slate-200 dark:border-zinc-800"
                          }`}
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div>
                              <div className="flex items-center gap-2">
                                <h3 className="text-base font-bold text-slate-900 dark:text-zinc-100">
                                  {ex.subject}
                                </h3>
                                <span
                                  className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${
                                    ex.days_remaining < 0
                                      ? "bg-slate-200 text-slate-600 dark:bg-zinc-800 dark:text-zinc-400"
                                      : urgent
                                      ? "bg-rose-500/15 text-rose-600 dark:text-rose-300"
                                      : "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                                  }`}
                                >
                                  {ex.days_remaining < 0
                                    ? "Abgeschlossen"
                                    : ex.days_remaining === 0
                                    ? "Heute!"
                                    : `Noch ${ex.days_remaining} Tage`}
                                </span>
                              </div>
                              <p className="mt-0.5 text-xs text-slate-500 dark:text-zinc-400">
                                {ex.exam_date} · {ex.exam_time} Uhr
                                {ex.room ? ` · Raum ${ex.room}` : ""} · Zielnote {ex.target_grade}
                              </p>
                            </div>

                            <div className="flex flex-wrap items-center gap-1.5">
                              <button
                                type="button"
                                disabled={busyAction === `plan-${ex.id}`}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setSelectedExamId(ex.id);
                                  void handleGenerateStudyPlan(ex.id);
                                }}
                                className="flex items-center gap-1 rounded-xl border border-indigo-500/40 bg-indigo-500/10 px-3 py-1.5 text-xs font-semibold text-indigo-700 hover:bg-indigo-500/20 dark:text-indigo-300"
                              >
                                {busyAction === `plan-${ex.id}` ? (
                                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                ) : (
                                  <Clock className="h-3.5 w-3.5" />
                                )}
                                <span>KI-Lernplan</span>
                              </button>

                              <button
                                type="button"
                                disabled={busyAction === `mock-${ex.id}`}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setSelectedExamId(ex.id);
                                  void handleGenerateMockExam(ex.id);
                                }}
                                className="flex items-center gap-1 rounded-xl bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-500"
                              >
                                {busyAction === `mock-${ex.id}` ? (
                                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                ) : (
                                  <FileText className="h-3.5 w-3.5" />
                                )}
                                <span>90-Min.-Probeklausur</span>
                              </button>

                              <button
                                type="button"
                                onClick={async (e) => {
                                  e.stopPropagation();
                                  await api.deleteExam(ex.id);
                                  await loadAllStudyData();
                                }}
                                className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-500/10 hover:text-rose-500"
                              >
                                <Trash2 className="h-4 w-4" />
                              </button>
                            </div>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>

              {/* Anzeige von KI-Lernplan & 90-Minuten-Probeklausur */}
              {activeExam && (activeExam.study_plan_md || activeExam.mock_exam_md) && (
                <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                  {activeExam.study_plan_md && (
                    <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-zinc-800 dark:bg-zinc-900">
                      <h3 className="mb-3 border-b border-slate-100 pb-2 text-base font-bold text-slate-900 dark:border-zinc-800 dark:text-zinc-100">
                        KI-Lernplan · {activeExam.subject}
                      </h3>
                      <div className="max-h-[520px] overflow-y-auto pr-1">
                        <RichContent content={activeExam.study_plan_md} />
                      </div>
                    </div>
                  )}

                  {activeExam.mock_exam_md && (
                    <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-zinc-800 dark:bg-zinc-900">
                      <div className="mb-3 flex items-center justify-between border-b border-slate-100 pb-2 dark:border-zinc-800">
                        <h3 className="text-base font-bold text-slate-900 dark:text-zinc-100">
                          90-Minuten-Probeklausur · {activeExam.subject}
                        </h3>
                        <select
                          value={mockScope}
                          onChange={(e) =>
                            setMockScope(e.target.value as "full_script" | "status_quo")
                          }
                          className="rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] dark:border-zinc-700 dark:bg-zinc-800"
                        >
                          <option value="full_script">Gesamtes Skript</option>
                          <option value="status_quo">Nur bis Status Quo</option>
                        </select>
                      </div>
                      <div className="max-h-[520px] overflow-y-auto pr-1">
                        <RichContent content={activeExam.mock_exam_md} />
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Handschriftliche Lösungen (Samsung Notes vom Galaxy Tab S8) Upload & KI-Korrektur */}
              <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-zinc-800 dark:bg-zinc-900">
                <h3 className="text-base font-bold text-slate-900 dark:text-zinc-100">
                  Handschriftliche Lösung korrigieren lassen (Samsung Notes PDF / Foto)
                </h3>
                <p className="mt-0.5 text-xs text-slate-500 dark:text-zinc-400">
                  Lade deinen mit S-Pen geschriebenen Rechenweg als PDF oder Bild hoch – Atlas prüft jeden Zwischenschritt auf Vorzeichen-, Einheiten- und Formelfehler.
                </p>

                <form
                  onSubmit={(e) => void handleUploadHandwrittenSolution(e)}
                  className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-4"
                >
                  <input
                    type="text"
                    value={subTitle}
                    onChange={(e) => setSubTitle(e.target.value)}
                    placeholder="Titel (z. B. Probeklausur Aufgabe 1-3)"
                    className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 outline-none focus:border-indigo-500 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100"
                  />
                  <input
                    type="text"
                    value={subTaskContext}
                    onChange={(e) => setSubTaskContext(e.target.value)}
                    placeholder="Optional: Aufgabenstellung / Hinweis"
                    className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 outline-none focus:border-indigo-500 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100"
                  />
                  <input
                    type="file"
                    accept=".pdf,image/*"
                    onChange={(e) => setSubFile(e.target.files?.[0] || null)}
                    className="rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-700 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-300"
                  />
                  <button
                    type="submit"
                    disabled={!subFile || busyAction === "grade-submission"}
                    className="flex items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
                  >
                    {busyAction === "grade-submission" ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <CheckCircle2 className="h-4 w-4" />
                    )}
                    <span>Lösung per KI korrigieren</span>
                  </button>
                </form>

                {submissions.length > 0 && (
                  <div className="mt-5 space-y-4">
                    {submissions.map((sub) => (
                      <div
                        key={sub.id}
                        className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 dark:border-zinc-800 dark:bg-zinc-950/60"
                      >
                        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <span className="text-sm font-bold text-slate-900 dark:text-zinc-100">
                              {sub.title}
                            </span>
                            {sub.score_estimate && (
                              <span className="rounded-full bg-indigo-500/15 px-2.5 py-0.5 text-xs font-semibold text-indigo-700 dark:text-indigo-300">
                                {sub.score_estimate}
                              </span>
                            )}
                          </div>
                          <button
                            type="button"
                            onClick={async () => {
                              await api.deleteSubmission(sub.id);
                              await loadAllStudyData();
                            }}
                            className="text-xs text-rose-500 hover:underline"
                          >
                            Entfernen
                          </button>
                        </div>
                        <RichContent content={sub.ai_correction_md} />
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </>
          )}

          {/* ===================================================================== */}
          {/* 3. FORMELSAMMLUNG (KATEX) & TÄGLICHES 3-FRAGEN-QUIZ (SM-2)            */}
          {/* ===================================================================== */}
          {section === "formulas" && (
            <>
              {/* Tägliches 3-Fragen-Wiederholungs-Quiz mit Spaced Repetition */}
              <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-zinc-800 dark:bg-zinc-900">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3 dark:border-zinc-800">
                  <div>
                    <h2 className="text-base font-bold text-slate-900 dark:text-zinc-100">
                      Tägliches 3-Fragen-Wiederholungs-Quiz (Spaced Repetition · SM-2)
                    </h2>
                    <p className="text-xs text-slate-500 dark:text-zinc-400">
                      Fällig heute: <strong>{quizStats?.due_today_count ?? 0}</strong> · Heute
                      wiederholt: <strong>{quizStats?.reviewed_today_count ?? 0}</strong> ·
                      Langzeit-gemeistert: <strong>{quizStats?.mastered_count ?? 0}</strong> /{" "}
                      {quizStats?.total_cards_count ?? 0}
                    </p>
                  </div>

                  {activeCourse && (
                    <button
                      type="button"
                      disabled={busyAction === "generate-quiz"}
                      onClick={() => void handleGenerateQuizCards()}
                      className="flex items-center gap-1.5 rounded-xl bg-indigo-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-indigo-500 disabled:opacity-50"
                    >
                      {busyAction === "generate-quiz" ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Sparkles className="h-3.5 w-3.5" />
                      )}
                      <span>Quiz-Fragen aus „{activeCourse.name}“ generieren</span>
                    </button>
                  )}
                </div>

                {currentQuizCard ? (
                  <div className="mt-4 space-y-4">
                    <div className="flex items-center justify-between text-xs text-slate-500 dark:text-zinc-400">
                      <span className="rounded-md bg-indigo-500/10 px-2.5 py-1 font-semibold text-indigo-600 dark:text-indigo-400">
                        {currentQuizCard.course_name} · {currentQuizCard.topic}
                      </span>
                      <span>
                        Intervall: {currentQuizCard.interval_days} Tag(e) · EF{" "}
                        {currentQuizCard.ease_factor}
                      </span>
                    </div>

                    <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 dark:border-zinc-800 dark:bg-zinc-950/60">
                      <RichContent content={currentQuizCard.question} />
                    </div>

                    {currentQuizCard.hint && (
                      <div>
                        <button
                          type="button"
                          onClick={() => setQuizShowHint(!quizShowHint)}
                          className="flex items-center gap-1 text-xs font-semibold text-indigo-600 hover:underline dark:text-indigo-400"
                        >
                          <HelpCircle className="h-3.5 w-3.5" />
                          <span>{quizShowHint ? "Hinweis ausblenden" : "Denk-Anstoß anzeigen"}</span>
                        </button>
                        {quizShowHint && (
                          <p className="mt-1.5 rounded-lg bg-amber-500/10 px-3 py-2 text-xs text-amber-900 dark:text-amber-200">
                            {currentQuizCard.hint}
                          </p>
                        )}
                      </div>
                    )}

                    <div className="space-y-2">
                      <textarea
                        rows={2}
                        value={quizUserAnswer}
                        onChange={(e) => setQuizUserAnswer(e.target.value)}
                        placeholder="Deine Antwort / Rechnung (optional von Atlas prüfen lassen)…"
                        className="w-full rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs text-slate-900 outline-none focus:border-indigo-500 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100"
                      />
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          disabled={!quizUserAnswer.trim() || busyAction === "eval-quiz"}
                          onClick={() => void handleEvaluateQuizAnswer()}
                          className="flex items-center gap-1.5 rounded-xl bg-indigo-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-indigo-500 disabled:opacity-50"
                        >
                          {busyAction === "eval-quiz" ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <Sparkles className="h-3.5 w-3.5" />
                          )}
                          <span>Antwort per KI prüfen</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => setQuizShowSolution(!quizShowSolution)}
                          className="rounded-xl border border-slate-200 px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800"
                        >
                          {quizShowSolution ? "Musterlösung verbergen" : "Musterlösung aufdecken"}
                        </button>
                      </div>
                    </div>

                    {quizAiFeedback && (
                      <div className="rounded-xl border border-indigo-500/30 bg-indigo-500/10 p-3.5 text-xs">
                        <div className="mb-1 font-bold text-indigo-700 dark:text-indigo-300">
                          Atlas Coaching-Feedback (Empfohlene Stufe: {quizAiFeedback.suggested_quality}/5)
                        </div>
                        <RichContent content={quizAiFeedback.feedback} />
                      </div>
                    )}

                    {quizShowSolution && (
                      <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-4">
                        <div className="mb-1 text-xs font-bold text-emerald-800 dark:text-emerald-300">
                          Musterlösung
                        </div>
                        <RichContent content={currentQuizCard.ideal_answer} />

                        <div className="mt-4 border-t border-emerald-500/20 pt-3">
                          <span className="mb-2 block text-xs font-semibold text-slate-700 dark:text-zinc-300">
                            Wie sicher saß die Antwort? (Berechnet nächstes Wiederholungsdatum):
                          </span>
                          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                            <button
                              type="button"
                              onClick={() => void handleRateQuizCard(1)}
                              className="rounded-xl bg-rose-600 py-2 text-xs font-semibold text-white hover:bg-rose-500"
                            >
                              Nochmal (1 Tag)
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleRateQuizCard(3)}
                              className="rounded-xl bg-amber-600 py-2 text-xs font-semibold text-white hover:bg-amber-500"
                            >
                              Schwer
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleRateQuizCard(4)}
                              className="rounded-xl bg-emerald-600 py-2 text-xs font-semibold text-white hover:bg-emerald-500"
                            >
                              Gut
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleRateQuizCard(5)}
                              className="rounded-xl bg-indigo-600 py-2 text-xs font-semibold text-white hover:bg-indigo-500"
                            >
                              Sehr einfach
                            </button>
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="mt-4 rounded-xl border border-dashed border-slate-200 py-8 text-center text-xs text-slate-500 dark:border-zinc-800 dark:text-zinc-400">
                    {quizStats && quizStats.total_cards_count > 0
                      ? "🎉 Stark! Alle heutigen Wiederholungs-Fragen sind erledigt."
                      : "Noch keine Quiz-Karten vorhanden. Lade ein Skript hoch und klicke oben rechts auf „Quiz-Fragen generieren“."}
                  </div>
                )}
              </div>

              {/* KaTeX-Formelsammlung inkl. automatischer Skript-Extraktion */}
              <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-zinc-800 dark:bg-zinc-900">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3 dark:border-zinc-800">
                  <div>
                    <h2 className="text-base font-bold text-slate-900 dark:text-zinc-100">
                      KaTeX-Formelsammlung & SI-Einheiten
                    </h2>
                    <p className="text-xs text-slate-500 dark:text-zinc-400">
                      Automatisch aus deinen Vorlesungsskripten extrahiert und mathematisch gerendert
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <div className="relative">
                      <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-400" />
                      <input
                        type="text"
                        value={formulaSearch}
                        onChange={(e) => setFormulaSearch(e.target.value)}
                        placeholder="Formel suchen…"
                        className="rounded-xl border border-slate-200 bg-slate-50 py-1.5 pl-8 pr-3 text-xs outline-none focus:border-indigo-500 dark:border-zinc-700 dark:bg-zinc-800"
                      />
                    </div>

                    {activeCourse && (
                      <button
                        type="button"
                        disabled={busyAction === "extract-formulas"}
                        onClick={() => void handleExtractFormulas()}
                        className="flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
                      >
                        {busyAction === "extract-formulas" ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <RefreshCw className="h-3.5 w-3.5" />
                        )}
                        <span>Formeln aus Skript extrahieren</span>
                      </button>
                    )}
                  </div>
                </div>

                {/* Manuelle Formel schnell ergänzen */}
                {activeCourse && (
                  <form
                    onSubmit={(e) => void handleAddManualFormula(e)}
                    className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-4"
                  >
                    <input
                      type="text"
                      value={manualFormulaTitle}
                      onChange={(e) => setManualFormulaTitle(e.target.value)}
                      placeholder="Formelname (z. B. Ideales Gasgesetz)"
                      className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs outline-none focus:border-indigo-500 dark:border-zinc-700 dark:bg-zinc-800"
                    />
                    <input
                      type="text"
                      value={manualFormulaLatex}
                      onChange={(e) => setManualFormulaLatex(e.target.value)}
                      placeholder="LaTeX (z. B. p \cdot V = n \cdot R \cdot T)"
                      className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-xs outline-none focus:border-indigo-500 dark:border-zinc-700 dark:bg-zinc-800"
                    />
                    <input
                      type="text"
                      value={manualFormulaTip}
                      onChange={(e) => setManualFormulaTip(e.target.value)}
                      placeholder="Optionaler Klausur-Tipp"
                      className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs outline-none focus:border-indigo-500 dark:border-zinc-700 dark:bg-zinc-800"
                    />
                    <button
                      type="submit"
                      disabled={!manualFormulaTitle.trim() || !manualFormulaLatex.trim()}
                      className="rounded-xl border border-indigo-500/40 bg-indigo-500/10 px-3 py-2 text-xs font-semibold text-indigo-700 hover:bg-indigo-500/20 disabled:opacity-40 dark:text-indigo-300"
                    >
                      + Formel hinzufügen
                    </button>
                  </form>
                )}

                <div className="mt-5 grid grid-cols-1 gap-4 md:grid-cols-2">
                  {filteredFormulas.length === 0 ? (
                    <div className="col-span-full py-8 text-center text-xs text-slate-400">
                      Noch keine Formeln für diesen Filter vorhanden. Klicke auf „Formeln aus Skript extrahieren“.
                    </div>
                  ) : (
                    filteredFormulas.map((f) => (
                      <div
                        key={f.id}
                        className="flex flex-col justify-between rounded-xl border border-slate-200 bg-slate-50/70 p-4 dark:border-zinc-800 dark:bg-zinc-950/60"
                      >
                        <div>
                          <div className="flex items-start justify-between gap-2">
                            <div>
                              <span className="rounded bg-indigo-500/10 px-2 py-0.5 text-[10px] font-semibold text-indigo-600 dark:text-indigo-400">
                                {f.category} {f.source_page ? `· ${f.source_page}` : ""}
                              </span>
                              <h3 className="mt-1 text-sm font-bold text-slate-900 dark:text-zinc-100">
                                {f.title}
                              </h3>
                            </div>
                            <button
                              type="button"
                              onClick={async () => {
                                await api.deleteFormula(f.id);
                                await loadAllStudyData();
                              }}
                              className="text-slate-400 hover:text-rose-500"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>

                          <div className="my-3 overflow-x-auto rounded-xl border border-slate-200/80 bg-white px-4 py-3 text-center dark:border-zinc-800 dark:bg-zinc-900">
                            <KatexFormula latex={f.latex} displayMode />
                          </div>

                          {f.variables.length > 0 && (
                            <div className="space-y-1 text-xs">
                              {f.variables.map((v, idx) => (
                                <div
                                  key={idx}
                                  className="flex items-center justify-between gap-2 border-b border-slate-200/50 pb-0.5 dark:border-zinc-800/70"
                                >
                                  <span className="font-medium text-slate-700 dark:text-zinc-300">
                                    <KatexFormula latex={v.symbol} /> — {v.meaning}
                                  </span>
                                  {v.unit && (
                                    <span className="shrink-0 rounded bg-slate-200/70 px-1.5 py-0.5 font-mono text-[11px] dark:bg-zinc-800">
                                      [{v.unit}]
                                    </span>
                                  )}
                                </div>
                              ))}
                            </div>
                          )}
                        </div>

                        {f.exam_tip && (
                          <p className="mt-3 rounded-lg bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-amber-900 dark:text-amber-200">
                            <strong>Klausur-Tipp:</strong> {f.exam_tip}
                          </p>
                        )}
                      </div>
                    ))
                  )}
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
