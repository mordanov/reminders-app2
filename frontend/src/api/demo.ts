import { APP_TIME_ZONE, addDays, contrastColor, localDateTimeValue, parseDate, reminderDateKey, toDateKey, zonedDateTimeToIso } from "../lib/date";
import { recurrenceDatesThrough } from "../lib/recurrence";
import { ApiError } from "../types";
import type {
  Calendar,
  Category,
  FloatingTask,
  HabitItem,
  HabitTracker,
  Locale,
  MonthData,
  Notebook,
  NotebookTab,
  NotebookUpdate,
  Preferences,
  Reminder,
  ReminderCreatePayload,
  ReminderSeriesScope,
  SearchFilters,
  Share,
  ShoppingList,
  Tag,
  User,
  Week,
  WeekNote,
} from "../types";

const user: User = { id: "user-demo", username: "demo", active: true };
const ids = {
  work: "cal-work",
  home: "cal-home",
  shared: "cal-shared",
  books: "cat-books",
  films: "cat-films",
  products: "cat-products",
  ideas: "cat-ideas",
  plans: "cat-plans",
  notes: "cat-notes",
};

interface DemoState {
  calendars: Calendar[];
  preferences: Preferences;
  reminders: Reminder[];
  categories: Category[];
  floating: FloatingTask[];
  tags: Tag[];
  shares: Record<string, Share[]>;
  notebooks?: Notebook[];
  weekNotes?: Record<string, string>;
  shoppingList?: Record<string, string>;
  habitTracker?: { habits: HabitItem[]; completions: Record<string, boolean> };
}

function uid(prefix: string): string {
  return `${prefix}-${Math.random().toString(36).slice(2, 10)}`;
}

let fallbackTabIdCounter = 0;

function notebookTabId(): string {
  const randomUUID = globalThis.crypto?.randomUUID;
  if (typeof randomUUID === "function") return randomUUID.call(globalThis.crypto);
  fallbackTabIdCounter += 1;
  const suffix = fallbackTabIdCounter.toString(16).padStart(12, "0").slice(-12);
  return `00000000-0000-4000-8000-${suffix}`;
}

function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(value);
}

function calendarDayNumber(value: string): number {
  const [year, month, day] = value.split("-").map(Number);
  return Date.UTC(year, month - 1, day) / 86_400_000;
}

function normalizeNotebookTabs(tabs: NotebookTab[]): NotebookTab[] {
  if (!Array.isArray(tabs) || tabs.length < 1 || tabs.length > 20) {
    throw new ApiError(422, "notebook must contain between 1 and 20 tabs");
  }
  const ordered = [...tabs].sort((left, right) => left.position - right.position);
  if (
    new Set(ordered.map((tab) => tab.id)).size !== ordered.length ||
    ordered.some((tab, position) =>
      typeof tab.id !== "string" || !isUuid(tab.id) ||
      typeof tab.title !== "string" || tab.title.length < 1 || tab.title.length > 100 ||
      typeof tab.content !== "string" ||
      !Number.isInteger(tab.position) || tab.position !== position
    )
  ) {
    throw new ApiError(422, "notebook tabs require unique IDs, valid titles, and contiguous positions");
  }
  return ordered;
}

function validateInterval(start: string | null | undefined, end: string | null | undefined): void {
  const offset = /(?:Z|[+-]\d{2}:?\d{2})$/i;
  if (!start || !end || !offset.test(start) || !offset.test(end) ||
      !Number.isFinite(Date.parse(start)) || !Number.isFinite(Date.parse(end)) ||
      Date.parse(end) <= Date.parse(start)) {
    throw new ApiError(422, "DATETIME reminders require an end after the start with explicit offsets");
  }
}

function initialState(): DemoState {
  const now = new Date();
  const weekday = now.getDay();
  const monday = new Date(now);
  monday.setDate(now.getDate() - (weekday === 0 ? 6 : weekday - 1));
  const day = (offset: number) => {
    const value = new Date(monday);
    value.setDate(value.getDate() + offset);
    return toDateKey(value);
  };
  const timed = (offset: number, hour: number) => {
    const value = new Date(`${day(offset)}T${String(hour).padStart(2, "0")}:00:00`);
    return value.toISOString();
  };
  const tags: Tag[] = [
    { id: "tag-focus", calendar_id: ids.work, name: "focus" },
    { id: "tag-meeting", calendar_id: ids.work, name: "meeting" },
    { id: "tag-home", calendar_id: ids.home, name: "home" },
    { id: "tag-reading", calendar_id: ids.home, name: "reading" },
  ];
  const reminders: Reminder[] = [
    {
      id: "rem-1",
      calendar_id: ids.work,
      kind: "DAY",
      text: "Подготовить план недели и выбрать три главных результата",
      due_date: day(0),
      due_at: null,
      ends_at: null,
      day_order: 0,
      completed: false,
      recurrence_end_date: null,
      version: 1,
      tag_ids: ["tag-focus"],
      created_at: now.toISOString(),
    },
    {
      id: "rem-2",
      calendar_id: ids.home,
      kind: "DAY",
      text: "Заказать продукты к ужину",
      due_date: day(0),
      due_at: null,
      ends_at: null,
      day_order: 1,
      completed: true,
      recurrence_end_date: null,
      version: 1,
      tag_ids: ["tag-home"],
      created_at: now.toISOString(),
    },
    {
      id: "rem-3",
      calendar_id: ids.work,
      kind: "DATETIME",
      text: "Еженедельная встреча команды",
      due_date: null,
      due_at: timed(1, 11),
      ends_at: timed(1, 12),
      day_order: null,
      completed: false,
      recurrence_end_date: null,
      version: 1,
      tag_ids: ["tag-meeting"],
      created_at: now.toISOString(),
    },
    {
      id: "rem-4",
      calendar_id: ids.shared,
      kind: "DAY",
      text: "Согласовать маршрут выходного дня",
      due_date: day(4),
      due_at: null,
      ends_at: null,
      day_order: 0,
      completed: false,
      recurrence_end_date: null,
      version: 1,
      tag_ids: [],
      created_at: now.toISOString(),
    },
    {
      id: "rem-5",
      calendar_id: ids.home,
      kind: "DATETIME",
      text: "Забрать заказ",
      due_date: null,
      due_at: timed(5, 13),
      ends_at: timed(5, 14),
      day_order: null,
      completed: false,
      recurrence_end_date: null,
      version: 1,
      tag_ids: ["tag-home"],
      created_at: now.toISOString(),
    },
  ];
  return {
    calendars: [
      {
        id: ids.work,
        owner_id: user.id,
        name: "Работа",
        color: "#556B58",
        text_color: contrastColor("#556B58"),
        version: 1,
        is_owner: true,
      },
      {
        id: ids.home,
        owner_id: user.id,
        name: "Личное",
        color: "#925B35",
        text_color: contrastColor("#925B35"),
        version: 1,
        is_owner: true,
      },
      {
        id: ids.shared,
        owner_id: "user-alex",
        name: "Семейный",
        color: "#6F6288",
        text_color: contrastColor("#6F6288"),
        version: 1,
        is_owner: false,
      },
    ],
    preferences: {
      selected_calendar_ids: [ids.work, ids.home, ids.shared],
      locale: "ru",
    },
    reminders,
    categories: [
      { id: ids.books, owner_id: user.id, name: "Книги", position: 0, global_category: false, version: 1 },
      { id: ids.films, owner_id: user.id, name: "Фильмы", position: 1, global_category: false, version: 1 },
      { id: ids.products, owner_id: user.id, name: "Продукты", position: 2, global_category: false, version: 1 },
      { id: ids.ideas, owner_id: user.id, name: "Идеи", position: 3, global_category: false, version: 1 },
      { id: ids.plans, owner_id: user.id, name: "Планы", position: 4, global_category: false, version: 1 },
      { id: ids.notes, owner_id: "user-alex", name: "Заметки Алексея", position: 5, global_category: true, version: 1 },
    ],
    floating: [
      { id: "float-1", calendar_id: ids.home, category_id: ids.books, text: "«Письма к молодому поэту»", completed: false, position: 0, version: 1 },
      { id: "float-2", calendar_id: ids.work, category_id: ids.ideas, text: "Шаблон тихого часа без уведомлений", completed: false, position: 0, version: 1 },
      { id: "float-3", calendar_id: ids.shared, category_id: ids.notes, text: "Взять плед и термос", completed: false, position: 0, version: 1 },
    ],
    tags,
    shares: {
      [ids.work]: [{ user: { id: "user-olga", username: "olga", active: true }, role: "EDITOR" }],
      [ids.home]: [],
    },
  };
}

const storageKey = "reminders2-demo-state-v2";

function load(): DemoState {
  try {
    const stored = localStorage.getItem(storageKey);
    if (!stored) return initialState();
    const loaded = JSON.parse(stored) as DemoState;
    loaded.reminders = loaded.reminders.map((item) => item.kind === "DATETIME" && item.due_at && !item.ends_at
      ? { ...item, ends_at: new Date(new Date(item.due_at).getTime() + 3_600_000).toISOString() }
      : item);
    loaded.notebooks = (loaded.notebooks ?? []).map((notebook) => ({
      ...notebook,
      tabs: notebook.tabs ?? [{ id: notebookTabId(), title: "Страница 1", content: notebook.content, position: 0 }],
    }));
    return loaded;
  } catch {
    return initialState();
  }
}

const state = load();

export function resetDemoState(): void {
  const fresh = initialState();
  state.calendars = fresh.calendars;
  state.preferences = fresh.preferences;
  state.reminders = fresh.reminders;
  state.categories = fresh.categories;
  state.floating = fresh.floating;
  state.tags = fresh.tags;
  state.shares = fresh.shares;
  state.notebooks = fresh.notebooks;
  save();
}

function save(): void {
  try {
    localStorage.setItem(storageKey, JSON.stringify(state));
  } catch {
    // Demo mode remains usable if storage is unavailable.
  }
}

function clone<T>(value: T): T {
  return structuredClone(value);
}

export const demoApi = {
  async me(): Promise<User> {
    return clone(user);
  },
  async preferences(): Promise<Preferences> {
    return clone(state.preferences);
  },
  async updatePreferences(payload: Partial<Preferences>): Promise<Preferences> {
    state.preferences = { ...state.preferences, ...payload };
    save();
    return clone(state.preferences);
  },
  async calendars(): Promise<Calendar[]> {
    return clone(state.calendars);
  },
  async createCalendar(payload: Pick<Calendar, "name" | "color">): Promise<Calendar> {
    const item: Calendar = {
      id: uid("cal"),
      owner_id: user.id,
      name: payload.name,
      color: payload.color,
      text_color: contrastColor(payload.color),
      version: 1,
      is_owner: true,
    };
    state.calendars.push(item);
    save();
    return clone(item);
  },
  async updateCalendar(calendar: Calendar, payload: Pick<Calendar, "name" | "color">): Promise<Calendar> {
    const index = state.calendars.findIndex((item) => item.id === calendar.id);
    state.calendars[index] = {
      ...state.calendars[index],
      ...payload,
      text_color: contrastColor(payload.color),
      version: state.calendars[index].version + 1,
    };
    save();
    return clone(state.calendars[index]);
  },
  async deleteCalendar(calendar: Pick<Calendar, "id" | "version">): Promise<void> {
    const { id } = calendar;
    state.calendars = state.calendars.filter((item) => item.id !== id);
    state.reminders = state.reminders.filter((item) => item.calendar_id !== id);
    state.floating = state.floating.filter((item) => item.calendar_id !== id);
    state.preferences.selected_calendar_ids = state.preferences.selected_calendar_ids.filter((item) => item !== id);
    save();
  },
  async shares(calendarId: string): Promise<Share[]> {
    return clone(state.shares[calendarId] ?? []);
  },
  async addShare(calendarId: string, username: string): Promise<Share> {
    const share: Share = { user: { id: uid("user"), username, active: true }, role: "EDITOR" };
    state.shares[calendarId] = [...(state.shares[calendarId] ?? []), share];
    save();
    return clone(share);
  },
  async removeShare(calendarId: string, userId: string): Promise<void> {
    state.shares[calendarId] = (state.shares[calendarId] ?? []).filter((item) => item.user.id !== userId);
    save();
  },
  async tags(calendarId: string): Promise<Tag[]> {
    return clone(state.tags.filter((item) => item.calendar_id === calendarId));
  },
  async createTag(calendarId: string, name: string): Promise<Tag> {
    const tag = { id: uid("tag"), calendar_id: calendarId, name };
    state.tags.push(tag);
    save();
    return clone(tag);
  },
  async week(start: string, calendarIds: string[]): Promise<Week> {
    const endDate = new Date(`${start}T00:00:00`);
    endDate.setDate(endDate.getDate() + 6);
    const end = toDateKey(endDate);
    return {
      start,
      end,
      reminders: clone(
        state.reminders.filter((item) => {
          const date = reminderDateKey(item);
          return date >= start && date <= end && calendarIds.includes(item.calendar_id);
        }),
      ),
    };
  },
  async search(filters: SearchFilters): Promise<Reminder[]> {
    const tagIds = filters.tag
      ? state.tags.filter((tag) => tag.name.toLocaleLowerCase().includes(filters.tag!.toLocaleLowerCase())).map((tag) => tag.id)
      : [];
    return clone(state.reminders.filter((item) =>
      (!filters.text || item.text.toLocaleLowerCase().includes(filters.text.toLocaleLowerCase())) &&
      (!filters.calendarId || item.calendar_id === filters.calendarId) &&
      (!filters.tag || item.tag_ids.some((id) => tagIds.includes(id))),
    ));
  },
  async createReminder(payload: ReminderCreatePayload): Promise<{ items: Reminder[]; warnings: string[] }> {
    const warnings: string[] = [];
    if (payload.kind === "DATETIME") {
      validateInterval(payload.due_at, payload.ends_at);
    } else if (payload.ends_at != null) {
      throw new ApiError(422, "DAY reminders forbid ends_at");
    }
    const startDate = payload.kind === "DAY"
      ? payload.due_date
      : payload.due_at ? localDateTimeValue(payload.due_at).slice(0, 10) : null;
    if (!startDate) throw new ApiError(422, "a due date or time is required");
    const period = payload.repeat ? payload.recurrence_period : null;
    const occurrenceDates = payload.repeat
      ? recurrenceDatesThrough(startDate, payload.recurrence_period, payload.recurrence_end_date)
      : [startDate];
    const count = occurrenceDates.length;
    const seriesId = payload.repeat ? uid("series") : null;
    const wallClock = payload.kind === "DATETIME" && payload.due_at
      ? localDateTimeValue(payload.due_at).slice(11)
      : null;
    const endWall = payload.ends_at ? localDateTimeValue(payload.ends_at) : null;
    const endDayOffset = endWall ? calendarDayNumber(endWall.slice(0, 10)) - calendarDayNumber(startDate) : 0;
    const items = occurrenceDates.map((occurrenceDate, offset) => {
      const dueDate = payload.kind === "DAY" ? occurrenceDate : null;
      const dueAt = wallClock
        ? occurrenceDate === startDate && payload.due_at
          ? new Date(payload.due_at).toISOString()
          : zonedDateTimeToIso(`${occurrenceDate}T${wallClock}`, APP_TIME_ZONE, "earlier")
        : null;
      if (state.reminders.some((item) => item.calendar_id === payload.calendar_id && item.text === payload.text && item.due_date === dueDate && item.due_at === dueAt)) {
        warnings.push(`duplicate allowed for occurrence ${offset + 1}`);
      }
      return {
        id: uid("rem"),
        calendar_id: payload.calendar_id,
        kind: payload.kind,
        text: payload.text,
        due_date: dueDate,
        due_at: dueAt,
        ends_at: endWall
          ? occurrenceDate === startDate && payload.ends_at
            ? new Date(payload.ends_at).toISOString()
            : zonedDateTimeToIso(`${toDateKey(addDays(parseDate(occurrenceDate), endDayOffset))}T${endWall.slice(11)}`, APP_TIME_ZONE, "earlier")
          : null,
        day_order: payload.kind === "DAY" ? state.reminders.filter((item) => item.due_date === dueDate).length : null,
        completed: payload.completed,
        series_id: seriesId,
        recurrence_period: period,
        recurrence_index: payload.repeat ? offset : null,
        recurrence_count: payload.repeat ? count : null,
        recurrence_end_date: payload.repeat ? payload.recurrence_end_date : null,
        version: 1,
        tag_ids: payload.tag_ids,
        created_at: new Date().toISOString(),
      } satisfies Reminder;
    });
    items.forEach((item) => {
      if (item.kind === "DATETIME") validateInterval(item.due_at, item.ends_at);
    });
    state.reminders.push(...items);
    save();
    return clone({ items, warnings });
  },

  async updateReminder(
    reminder: Reminder,
    payload: Partial<Reminder>,
    scope: ReminderSeriesScope = "single",
  ): Promise<Reminder> {
    const index = state.reminders.findIndex((item) => item.id === reminder.id);
    const hasStart = Object.hasOwn(payload, "due_at");
    const hasEnd = Object.hasOwn(payload, "ends_at");
    if (hasStart !== hasEnd) throw new ApiError(422, "due_at and ends_at must be provided together");
    if (hasStart) {
      if (reminder.kind !== "DATETIME") throw new ApiError(422, "DAY reminders forbid timed intervals");
      validateInterval(payload.due_at, payload.ends_at);
    }
    const dateDelta = payload.due_date && reminder.due_date
      ? calendarDayNumber(payload.due_date) - calendarDayNumber(reminder.due_date)
      : 0;
    const timeDelta = payload.due_at && reminder.due_at
      ? new Date(payload.due_at).getTime() - new Date(reminder.due_at).getTime()
      : 0;
    const endDelta = payload.ends_at && reminder.ends_at
      ? new Date(payload.ends_at).getTime() - new Date(reminder.ends_at).getTime()
      : 0;
    const targets = scope === "future" && reminder.series_id
      ? state.reminders.filter((item) =>
          item.series_id === reminder.series_id &&
          (item.recurrence_index ?? 0) >= (reminder.recurrence_index ?? 0)
        )
      : [state.reminders[index]];
    const updates = targets.map((item) => {
      const next = { ...payload };
      if (dateDelta && item.due_date) {
        next.due_date = toDateKey(addDays(parseDate(item.due_date), dateDelta));
      }
      if (payload.ends_at && item.ends_at) {
        next.ends_at = new Date(new Date(item.ends_at).getTime() + endDelta).toISOString();
      }
      if (payload.due_at && item.due_at) {
        next.due_at = new Date(new Date(item.due_at).getTime() + timeDelta).toISOString();
      }
      if (hasStart) validateInterval(next.due_at, next.ends_at);
      return { item, next };
    });
    updates.forEach(({ item, next }) => Object.assign(item, next, { version: item.version + 1 }));
    save();
    return clone(state.reminders[index]);
  },
  async deleteReminder(
    reminder: Reminder,
    scope: ReminderSeriesScope = "single",
  ): Promise<void> {
    state.reminders = state.reminders.filter((item) => {
      if (scope === "future" && reminder.series_id && item.series_id === reminder.series_id) {
        return (item.recurrence_index ?? 0) < (reminder.recurrence_index ?? 0);
      }
      return item.id !== reminder.id;
    });
    save();
  },
  async updateDayBoard(
    columns: Array<{ date: string; reminder_ids: string[] }>,
    versions: Record<string, number>,
  ): Promise<Reminder[]> {
    void versions;
    const changed: Reminder[] = [];
    columns.forEach((column) => {
      column.reminder_ids.forEach((id, index) => {
        const reminder = state.reminders.find((item) => item.id === id);
        if (reminder) {
          reminder.due_date = column.date;
          reminder.day_order = index;
          reminder.version += 1;
          changed.push(reminder);
        }
      });
    });
    save();
    return clone(changed);
  },
  async categories(): Promise<Category[]> {
    return clone(state.categories.sort((a, b) => a.position - b.position));
  },
  async createCategory(name: string): Promise<Category> {
    const category = { id: uid("cat"), owner_id: user.id, name, position: state.categories.length, global_category: false, version: 1 };
    state.categories.push(category);
    save();
    return clone(category);
  },
  async updateCategory(input: Category, name: string): Promise<Category> {
    const category = state.categories.find((item) => item.id === input.id)!;
    category.name = name;
    category.version += 1;
    save();
    return clone(category);
  },
  async deleteCategory(category: Pick<Category, "id" | "version">): Promise<void> {
    const { id } = category;
    state.categories = state.categories.filter((item) => item.id !== id);
    save();
  },
  async reorderCategories(
    idsToOrder: string[],
    versions: Record<string, number>,
  ): Promise<Category[]> {
    void versions;
    idsToOrder.forEach((id, position) => {
      const item = state.categories.find((category) => category.id === id);
      if (item) item.position = position;
    });
    save();
    return clone(state.categories);
  },
  async floatingTasks(calendarIds: string[]): Promise<FloatingTask[]> {
    return clone(state.floating.filter((item) => calendarIds.includes(item.calendar_id)));
  },
  async createFloating(payload: Omit<FloatingTask, "id" | "position" | "version">): Promise<FloatingTask> {
    const task = { ...payload, id: uid("float"), position: state.floating.filter((item) => item.category_id === payload.category_id).length, version: 1 };
    state.floating.push(task);
    save();
    return clone(task);
  },
  async updateFloating(task: FloatingTask, payload: Partial<FloatingTask>): Promise<FloatingTask> {
    const index = state.floating.findIndex((item) => item.id === task.id);
    state.floating[index] = { ...state.floating[index], ...payload, version: state.floating[index].version + 1 };
    save();
    return clone(state.floating[index]);
  },
  async deleteFloating(task: Pick<FloatingTask, "id" | "version">): Promise<void> {
    const { id } = task;
    state.floating = state.floating.filter((item) => item.id !== id);
    save();
  },
  async reorderFloating(
    idsToOrder: string[],
    versions: Record<string, number>,
  ): Promise<FloatingTask[]> {
    void versions;
    idsToOrder.forEach((id, position) => {
      const item = state.floating.find((task) => task.id === id);
      if (item) item.position = position;
    });
    save();
    return clone(state.floating);
  },
  setLocale(locale: Locale): void {
    state.preferences.locale = locale;
    save();
  },
  async notebooks(): Promise<Notebook[]> {
    return clone(state.notebooks ?? []);
  },
  async createNotebook(title: string): Promise<Notebook> {
    const notebook: Notebook = {
      id: `nb-${Date.now()}`,
      owner_id: user.id,
      title,
      content: "",
      tabs: [{ id: notebookTabId(), title: "Страница 1", content: "", position: 0 }],
      position: (state.notebooks ?? []).length,
      version: 1,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };
    state.notebooks = [...(state.notebooks ?? []), notebook];
    save();
    return clone(notebook);
  },
  async updateNotebook(notebook: Notebook, payload: NotebookUpdate): Promise<Notebook> {
    const item = (state.notebooks ?? []).find((n) => n.id === notebook.id);
    if (!item) throw new Error("notebook not found");
    if (item.version !== notebook.version) throw new ApiError(409, "stale notebook version");
    const tabs = payload.tabs === undefined ? undefined : normalizeNotebookTabs(payload.tabs);
    if (payload.title !== undefined) item.title = payload.title;
    if (tabs !== undefined) {
      item.tabs = tabs;
      item.content = item.tabs[0].content;
    } else if (payload.content !== undefined) {
      item.content = payload.content;
      item.tabs[0].content = payload.content;
    }
    item.version += 1;
    item.updated_at = new Date().toISOString();
    save();
    return clone(item);
  },
  async deleteNotebook(notebook: Pick<Notebook, "id" | "version">): Promise<void> {
    state.notebooks = (state.notebooks ?? []).filter((n) => n.id !== notebook.id);
    save();
  },
  async month(yearMonth: string, calendarIds: string[]): Promise<MonthData> {
    const [year, month] = yearMonth.split("-").map(Number);
    const monthStart = new Date(year, month - 1, 1);
    const nextMonth = new Date(year, month, 1);
    const reminders = state.reminders.filter((r) => {
      const calOk = !calendarIds.length || calendarIds.includes(r.calendar_id);
      if (!calOk) return false;
      if (r.due_date) {
        return r.due_date >= toDateKey(monthStart) && r.due_date < toDateKey(nextMonth);
      }
      return false;
    });
    return { year, month, reminders: clone(reminders) };
  },
  async weekNote(weekStart: string): Promise<WeekNote> {
    const content = (state.weekNotes ?? {})[weekStart] ?? "";
    return { week_start: weekStart, content };
  },
  async updateWeekNote(weekStart: string, content: string): Promise<WeekNote> {
    state.weekNotes = { ...(state.weekNotes ?? {}), [weekStart]: content };
    save();
    return { week_start: weekStart, content };
  },
  async shoppingList(): Promise<ShoppingList> {
    return { data: state.shoppingList ?? {} };
  },
  async updateShoppingList(data: Record<string, string>): Promise<ShoppingList> {
    state.shoppingList = data;
    save();
    return { data };
  },
  async habitTracker(): Promise<HabitTracker> {
    return { habits: state.habitTracker?.habits ?? [], completions: state.habitTracker?.completions ?? {} };
  },
  async updateHabitTracker(
    habits: HabitItem[],
    completions: Record<string, boolean>,
  ): Promise<HabitTracker> {
    state.habitTracker = { habits, completions };
    save();
    return { habits, completions };
  },
};
