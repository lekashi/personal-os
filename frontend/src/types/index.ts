export type MainTabId =
  | "home"
  | "chat"
  | "dashboard"
  | "kalender"
  | "studium"
  | "gedaechtnis"
  | "einstellungen";

export type ThemeMode = "light" | "dark";
export type StorageMode = "cloud" | "local" | "incognito";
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
  gdrive_folder_id: string;
  ai_name: string;
  ai_voice: string;
  sync_mode: "auto" | "manual";
  last_sync_at: string | null;
  sync_status: string;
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
  gdrive_folder_id?: string;
  ai_name?: string;
  ai_voice?: string;
  sync_mode?: "auto" | "manual";
  auto_backup_enabled?: boolean;
  auto_backup_time?: string;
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
  api_usage: ApiUsageStats;
  sync_mode: "auto" | "manual";
  sync_status: string;
  last_sync_at: string | null;
  last_backup_at: string | null;
  next_scheduled_backup: string;
  upcoming_today: CalendarOccurrence | null;
  upcoming_is_now: boolean;
}
