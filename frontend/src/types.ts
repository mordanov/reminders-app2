export type Locale = "ru" | "en";
export type ReminderKind = "DAY" | "DATETIME";
export type RecurrencePeriod = "DAILY" | "WEEKDAYS" | "WEEKLY" | "BIWEEKLY" | "MONTHLY";
export type ReminderSeriesScope = "single" | "future";

export interface User {
  id: string;
  username: string;
  active: boolean;
}

export interface Calendar {
  id: string;
  owner_id: string;
  name: string;
  color: string;
  text_color: string;
  version: number;
  is_owner: boolean;
}

export interface Share {
  user: User;
  role: "EDITOR";
}

export interface Tag {
  id: string;
  calendar_id: string;
  name: string;
}

export interface Reminder {
  id: string;
  calendar_id: string;
  kind: ReminderKind;
  text: string;
  due_date: string | null;
  due_at: string | null;
  ends_at: string | null;
  day_order: number | null;
  completed: boolean;
  series_id?: string | null;
  recurrence_period?: RecurrencePeriod | null;
  recurrence_index?: number | null;
  recurrence_count?: number | null;
  recurrence_end_date: string | null;
  version: number;
  tag_ids: string[];
  created_at: string;
}

export interface Week {
  start: string;
  end: string;
  reminders: Reminder[];
}

export interface Category {
  id: string;
  owner_id: string | null;
  name: string;
  position: number;
  global_category: boolean;
  version: number;
}

export interface FloatingTask {
  id: string;
  calendar_id: string;
  category_id: string;
  text: string;
  completed: boolean;
  position: number;
  version: number;
}

export interface Preferences {
  selected_calendar_ids: string[];
  locale: Locale;
}

export interface ReminderDraft {
  calendar_id: string;
  kind: ReminderKind;
  text: string;
  due_date: string | null;
  due_at: string | null;
  ends_at: string | null;
  completed: boolean;
  tag_ids: string[];
  repeat: boolean;
  recurrence_period: RecurrencePeriod | null;
  recurrence_end_date: string | null;
}

export type ReminderCreatePayload = Omit<ReminderDraft, "ends_at" | "repeat" | "recurrence_period" | "recurrence_end_date"> & { ends_at?: string | null } & (
  | { repeat: false; recurrence_period?: never; recurrence_end_date?: never; recurrence_count?: never }
  | { repeat: true; recurrence_period: RecurrencePeriod; recurrence_end_date: string; recurrence_count?: never }
);

export interface SearchFilters {
  text?: string;
  tag?: string;
  calendarId?: string;
}

export interface NotebookTab {
  id: string;
  title: string;
  content: string;
  position: number;
}

export type NotebookUpdate = {
  title?: string;
  content?: string;
  tabs?: NotebookTab[];
};

export interface Notebook {
  tabs: NotebookTab[];
  id: string;
  owner_id: string;
  title: string;
  content: string;
  position: number;
  version: number;
  created_at: string;
  updated_at: string;
}

export interface WeekNote {
  week_start: string;
  content: string;
}

export interface MonthData {
  year: number;
  month: number;
  reminders: Reminder[];
}

export interface HabitItem {
  id: string;
  name: string;
}

export interface HabitTracker {
  habits: HabitItem[];
  completions: Record<string, boolean>;
}

export interface ShoppingList {
  data: Record<string, string>;
}

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    public detail = message,
  ) {
    super(message);
    this.name = "ApiError";
  }
}
