export type MainTabId =
  | "home"
  | "chat"
  | "dashboard"
  | "kalender"
  | "studium"
  | "gedaechtnis"
  | "einstellungen";

export type ThemeMode = "light" | "dark";
export type StorageMode = "cloud" | "local" | "incognito" | "secret_local";
export type CalendarCategory = "local" | "external";
export type CalendarViewMode = "month" | "day";
export type RecurrenceType =
  | "none"
  | "daily"
  | "weekly"
  | "biweekly"
  | "monthly"
  | "yearly";

export interface GeminiModelInfo {
  id: string;
  label: string;
  badge: string;
  description: string;
  input_eur_per_1m: number;
  output_eur_per_1m: number;
}

export interface ChatAttachmentPayload {
  filename: string;
  mime_type: string;
  data_base64: string;
}

export interface ChatMessageItem {
  id: string;
  role: "user" | "model";
  content: string;
  model?: string | null;
  input_tokens?: number;
  output_tokens?: number;
  created_at: string;
}

export interface CloudChatSummary {
  id: string;
  title: string;
  model: string;
  pinned: boolean;
  message_count: number;
  created_at: string;
  updated_at: string;
}

export interface CloudChatDetail {
  id: string;
  title: string;
  model: string;
  system_prompt?: string | null;
  pinned: boolean;
  created_at: string;
  updated_at: string;
  messages: ChatMessageItem[];
}

export interface LocalChatSession {
  id: string;
  title: string;
  model: string;
  created_at: string;
  updated_at: string;
  messages: ChatMessageItem[];
}

export interface CalendarOccurrence {
  id: string;
  title: string;
  description: string;
  date: string;
  base_date: string;
  start_time: string;
  end_time: string;
  category: CalendarCategory;
  recurrence: RecurrenceType;
  recurrence_end?: string | null;
  location?: string | null;
  completed: boolean;
  reminder_minutes?: number | null;
  notified?: boolean;
  is_recurring_instance: boolean;
}

export interface CalendarEventInput {
  title: string;
  description: string;
  date: string;
  start_time: string;
  end_time: string;
  category: CalendarCategory;
  recurrence: RecurrenceType;
  recurrence_end?: string | null;
  location?: string | null;
  completed?: boolean;
  reminder_minutes?: number | null;
  force?: boolean;
}

export interface CalendarConflictItem {
  id: string;
  title: string;
  date: string;
  start_time: string;
  end_time: string;
  category: CalendarCategory;
  recurrence: RecurrenceType;
}

export interface AppSettings {
  theme_mode: ThemeMode;
  brightness: number;
  gemini_api_key_configured: boolean;
  gemini_api_key_masked: string;
  gemini_key_source: "database" | "env" | "none";
  default_gemini_model: string;
  gdrive_client_id: string;
  gdrive_client_secret_configured?: boolean;
  gdrive_folder_id: string;
  gdrive_connected?: boolean;
  gdrive_user_email?: string;
  gdrive_token_expires_at?: string | null;
  ai_name: string;
  ai_voice: string;
  atlas_gmail_address?: string;
  atlas_gmail_app_password_configured?: boolean;
  atlas_gmail_app_password_masked?: string;
  chat_mic_enabled?: boolean;
  preferred_mic_device_id?: string;
  voice_auto_listen?: boolean;
  sync_mode: "auto" | "manual";
  last_sync_at: string | null;
  sync_status: string;
  last_sync_summary?: string;
  auto_backup_enabled: boolean;
  auto_backup_time: string;
  last_backup_at: string | null;
  last_backup_filename: string | null;
}

export interface SettingsUpdatePayload {
  theme_mode?: ThemeMode;
  brightness?: number;
  gemini_api_key?: string;
  clear_gemini_api_key?: boolean;
  default_gemini_model?: string;
  gdrive_client_id?: string;
  gdrive_client_secret?: string;
  clear_gdrive_client_secret?: boolean;
  gdrive_folder_id?: string;
  ai_name?: string;
  ai_voice?: string;
  atlas_gmail_address?: string;
  atlas_gmail_app_password?: string;
  clear_atlas_gmail_app_password?: boolean;
  chat_mic_enabled?: boolean;
  preferred_mic_device_id?: string;
  voice_auto_listen?: boolean;
  sync_mode?: "auto" | "manual";
  auto_backup_enabled?: boolean;
  auto_backup_time?: string;
}

export interface DriveStatus {
  client_id_configured: boolean;
  client_id: string;
  client_secret_configured: boolean;
  has_refresh_token: boolean;
  connected: boolean;
  user_email: string;
  token_expires_at: string | null;
  target_folder_spec: string;
  resolved_folder_id: string;
  tracked_files_count: number;
  last_sync_at: string | null;
  last_sync_summary: string;
}

export interface DriveSyncReport {
  ok: boolean;
  connected: boolean;
  folder_id: string;
  folder_name: string;
  uploaded: number;
  downloaded: number;
  imported_courses: number;
  backed_up_db: boolean;
  synced_files: string[];
  errors: string[];
  synced_at: string;
}

export interface StudyCourse {
  id: string;
  name: string;
  short_code: string;
  semester: string;
  color: string;
  script_filename: string | null;
  script_page_count: number;
  status_quo_page: number;
  master_summary: string;
  drive_folder_id?: string | null;
  drive_scripts_folder_id?: string | null;
  drive_lectures_folder_id?: string | null;
  drive_solutions_folder_id?: string | null;
  session_count: number;
  formula_count: number;
  created_at: string;
  updated_at: string;
}

export interface LectureSession {
  id: string;
  course_id: string;
  title: string;
  session_date: string;
  audio_filename: string | null;
  session_pdf_filename: string | null;
  transcript: string;
  notes: string;
  ai_summary: string;
  script_alignment: string;
  covered_pages: string;
  created_at: string;
  updated_at: string;
}

export interface StudyExam {
  id: string;
  course_id: string | null;
  subject: string;
  exam_date: string;
  exam_time: string;
  room: string;
  target_grade: string;
  topics: string;
  status: string;
  days_remaining: number;
  study_plan_md: string;
  mock_exam_md: string;
  created_at: string;
  updated_at: string;
}

export interface ExamSubmission {
  id: string;
  exam_id: string | null;
  course_id: string | null;
  title: string;
  filename: string;
  mime_type: string;
  task_context: string;
  ai_correction_md: string;
  score_estimate: string;
  created_at: string;
}

export interface FormulaVariable {
  symbol: string;
  meaning: string;
  unit: string;
}

export interface FormulaItem {
  id: string;
  course_id: string;
  course_name: string;
  title: string;
  latex: string;
  variables: FormulaVariable[];
  category: string;
  exam_tip: string;
  source_page: string;
  created_at: string;
}

export interface QuizCard {
  id: string;
  course_id: string | null;
  course_name: string;
  topic: string;
  question: string;
  ideal_answer: string;
  hint: string;
  repetitions: number;
  interval_days: number;
  ease_factor: number;
  next_review_date: string;
  last_score: number | null;
  total_reviews: number;
}

export interface DailyQuizStats {
  due_today_count: number;
  total_cards_count: number;
  reviewed_today_count: number;
  mastered_count: number;
  daily_three: QuizCard[];
}

export interface DailyBriefing {
  briefing_date: string;
  content_md: string;
  highlights: {
    date_iso?: string;
    weekday_de?: string;
    appointments_today?: Array<{
      title: string;
      start_time: string;
      end_time: string;
      location: string;
      completed: boolean;
    }>;
    routines_today?: Array<{
      id: string;
      title: string;
      start_time: string;
      end_time: string;
      completed: boolean;
    }>;
    open_routines_count?: number;
    upcoming_exams?: Array<{
      id: string;
      subject: string;
      exam_date: string;
      days_remaining: number;
    }>;
    due_quiz_count?: number;
    total_quiz_count?: number;
  };
  model: string;
  updated_at: string;
}

export type MemoryCategory = "knowledge" | "preference" | "project" | "study" | "goal";

export interface MemoryItem {
  id: string;
  title: string;
  content: string;
  category: MemoryCategory;
  tags: string;
  pinned: boolean;
  source: string;
  created_at: string;
  updated_at: string;
}

export type MemoryFactCategory =
  | "person"
  | "studium"
  | "praeferenz"
  | "projekt"
  | "allgemein";

export type MemoryFactSource =
  | "auto_chat"
  | "auto_voice"
  | "manual"
  | "gemini_import";

export interface MemoryFact {
  id: string;
  category: MemoryFactCategory;
  content: string;
  source: MemoryFactSource;
  created_at: string;
  updated_at: string;
}

export interface MemoryImportResponse {
  added: number;
  updated: number;
  skipped_duplicates: number;
  items: MemoryFact[];
}

export interface VoiceTurnResponse {
  reply: string;
  model: string;
  input_tokens: number;
  output_tokens: number;
  estimated_cost_eur: number;
  calendar_updated?: boolean;
}

export interface VoiceAudioTurnResponse {
  transcript: string;
  reply: string;
  model: string;
  input_tokens: number;
  output_tokens: number;
  estimated_cost_eur: number;
  calendar_updated?: boolean;
}

export interface KnowledgeGraphNode {
  id: string;
  label: string;
  kind: string;
  detail: string;
}

export interface KnowledgeGraphEdge {
  source: string;
  target: string;
  label: string;
}

export interface EmailNotificationItem {
  id: string;
  imap_uid: string;
  sender: string;
  subject: string;
  snippet: string;
  summary: string;
  notified_ui: boolean;
  announced_voice: boolean;
  is_read: boolean;
  received_at: string;
  created_at: string;
}

export interface EmailDraftItem {
  id: string;
  to_address: string;
  subject: string;
  body: string;
  status: string;
  source: string;
  error_message: string;
  created_at: string;
  updated_at: string;
  sent_at?: string | null;
}

export interface ApiUsageStats {
  month_label: string;
  month_input_tokens: number;
  month_output_tokens: number;
  month_total_tokens: number;
  month_cost_eur: number;
  month_requests: number;
  today_total_tokens: number;
  today_cost_eur: number;
  all_time_total_tokens: number;
  all_time_cost_eur: number;
}

export interface BackupFileInfo {
  filename: string;
  size_bytes: number;
  created_at: string;
}

export interface BackupStatus {
  auto_backup_enabled: boolean;
  auto_backup_time: string;
  next_scheduled_backup: string;
  last_backup_at: string | null;
  last_backup_filename: string | null;
  database_size_bytes: number;
  backup_count: number;
  recent_backups: BackupFileInfo[];
}

export interface SystemStatus {
  online: boolean;
  server_time: string;
  timezone: string;
  gemini_configured: boolean;
  gdrive_connected?: boolean;
  api_usage: ApiUsageStats;
  sync_mode: "auto" | "manual";
  sync_status: string;
  last_sync_at: string | null;
  last_sync_summary?: string;
  last_backup_at: string | null;
  next_scheduled_backup: string;
  upcoming_today: CalendarOccurrence | null;
  upcoming_is_now: boolean;
}
