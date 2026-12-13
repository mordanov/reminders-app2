import { beforeEach, describe, expect, it, vi } from "vitest";
import { demoApi, resetDemoState } from "./demo";

describe("demo API", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    resetDemoState();
  });

  it("supports preferences, calendars, sharing, and tags", async () => {
    expect((await demoApi.me()).username).toBe("demo");
    const preferences = await demoApi.preferences();
    expect(preferences.selected_calendar_ids).toHaveLength(3);
    expect((await demoApi.updatePreferences({ locale: "en" })).locale).toBe("en");
    demoApi.setLocale("ru");
    expect((await demoApi.preferences()).locale).toBe("ru");

    const original = await demoApi.calendars();
    const created = await demoApi.createCalendar({ name: "Travel", color: "#FFFF00" });
    expect(created.text_color).toBe("#000000");
    expect(await demoApi.updateCalendar(created, { name: "Trips", color: "#FFFFFF" })).toMatchObject({
      name: "Trips",
      version: 2,
      text_color: "#000000",
    });
    expect(await demoApi.shares(created.id)).toEqual([]);
    const share = await demoApi.addShare(created.id, "maria");
    expect((await demoApi.shares(created.id))[0].user.username).toBe("maria");
    await demoApi.removeShare(created.id, share.user.id);
    expect(await demoApi.shares(created.id)).toEqual([]);

    const tag = await demoApi.createTag(created.id, "packing");
    expect(await demoApi.tags(created.id)).toContainEqual(tag);
    await demoApi.deleteCalendar(created);
    expect(await demoApi.calendars()).toHaveLength(original.length);
  });

  it("creates notebooks with a tab and synchronizes tab and legacy content updates", async () => {
    const notebook = await demoApi.createNotebook("Notes");
    expect(notebook.tabs).toHaveLength(1);
    expect(notebook.tabs[0]).toMatchObject({ title: "Страница 1", content: "", position: 0 });
    expect(notebook.tabs[0].id).toMatch(/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i);

    const tabs = [
      { id: "00000000-0000-4000-8000-000000000002", title: "Second", content: "Two", position: 1 },
      { id: "00000000-0000-4000-8000-000000000001", title: "First", content: "One", position: 0 },
    ];
    const updated = await demoApi.updateNotebook(notebook, { title: "Updated", tabs });
    expect(updated).toMatchObject({ title: "Updated", content: "One", version: notebook.version + 1 });
    expect(updated.tabs.map((tab) => tab.id)).toEqual([
      "00000000-0000-4000-8000-000000000001",
      "00000000-0000-4000-8000-000000000002",
    ]);

    const legacy = await demoApi.updateNotebook(updated, { content: "Legacy" });
    expect(legacy).toMatchObject({ content: "Legacy", version: updated.version + 1 });
    expect(legacy.tabs.map((tab) => tab.content)).toEqual(["Legacy", "Two"]);

    await expect(demoApi.updateNotebook(legacy, {
      tabs: [{ ...legacy.tabs[0], id: "not-a-uuid" }],
    })).rejects.toMatchObject({ status: 422 });
    await expect(demoApi.updateNotebook(notebook, { title: "Stale" })).rejects.toMatchObject({ status: 409 });
    await expect(demoApi.updateNotebook(legacy, {
      title: "Invalid partial change",
      tabs: [legacy.tabs[0], { ...legacy.tabs[1], id: legacy.tabs[0].id }],
    })).rejects.toMatchObject({ status: 422 });
    const unchanged = await demoApi.updateNotebook(legacy, { content: "Still valid" });
    expect(unchanged.title).toBe("Updated");
  });

  it("uses deterministic UUIDs when crypto.randomUUID is unavailable", async () => {
    vi.stubGlobal("crypto", {});
    try {
      const first = await demoApi.createNotebook("First");
      const second = await demoApi.createNotebook("Second");
      expect(first.tabs[0].id).toBe("00000000-0000-4000-8000-000000000001");
      expect(second.tabs[0].id).toBe("00000000-0000-4000-8000-000000000002");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("creates, finds, updates, reorders, and deletes both reminder kinds", async () => {
    const calendars = await demoApi.calendars();
    const calendarId = calendars[0].id;
    const existingWeek = await demoApi.week("2026-08-24", calendars.map((calendar) => calendar.id));
    expect(existingWeek.end).toBe("2026-08-30");

    const dayResult = await demoApi.createReminder({
      calendar_id: calendarId,
      kind: "DAY",
      text: "Coverage task",
      due_date: "2026-08-24",
      due_at: null,
      completed: false,
      tag_ids: [],
      repeat: true,
      recurrence_period: "BIWEEKLY",
      recurrence_end_date: "2026-09-07",
    });
    expect(dayResult.items).toHaveLength(2);
    const duplicate = await demoApi.createReminder({
      calendar_id: calendarId,
      kind: "DAY",
      text: "Coverage task",
      due_date: "2026-08-24",
      due_at: null,
      completed: false,
      tag_ids: [],
      repeat: false,
    });
    expect(duplicate.warnings).toHaveLength(1);

    const timed = await demoApi.createReminder({
      calendar_id: calendarId,
      kind: "DATETIME",
      text: "Timed coverage",
      due_date: null,
      due_at: "2026-08-25T09:00:00Z",
      ends_at: "2026-08-25T10:00:00Z",
      completed: true,
      tag_ids: [],
      repeat: false,
    });
    expect(timed.items[0].day_order).toBeNull();

    const found = await demoApi.search({ text: "coverage", calendarId, tag: "missing" });
    expect(found).toEqual([]);
    expect(await demoApi.search({ text: "timed", calendarId })).toHaveLength(1);
    expect(await demoApi.search({})).not.toHaveLength(0);

    const updated = await demoApi.updateReminder(dayResult.items[0], { completed: true });
    expect(updated).toMatchObject({ completed: true, version: 2 });
    const changed = await demoApi.updateDayBoard(
      [{ date: "2026-08-27", reminder_ids: [updated.id, "missing"] }],
      { [updated.id]: updated.version, missing: 1 },
    );
    expect(changed).toHaveLength(1);
    await demoApi.deleteReminder(updated);
    expect((await demoApi.search({ text: "Coverage task" })).some((item) => item.id === updated.id)).toBe(false);
  });

  it("includes a Sunday one-off reminder in its week but not the following week", async () => {
    const calendar = (await demoApi.calendars())[0];
    const created = await demoApi.createReminder({
      calendar_id: calendar.id, kind: "DAY", text: "Sunday task", due_date: "2026-08-30",
      due_at: null, completed: false, tag_ids: [], repeat: false,
    });
    expect(created.items[0].due_date).toBe("2026-08-30");
    expect((await demoApi.week("2026-08-24", [calendar.id])).reminders).toContainEqual(created.items[0]);
    expect((await demoApi.week("2026-08-31", [calendar.id])).reminders).not.toContainEqual(created.items[0]);
  });

  it("moves future date-only reminders by calendar days across daylight-saving time", async () => {
    const calendar = (await demoApi.calendars())[0];
    const created = await demoApi.createReminder({
      calendar_id: calendar.id,
      kind: "DAY",
      text: "DST series",
      due_date: "2026-03-28",
      due_at: null,
      completed: false,
      tag_ids: [],
      repeat: true,
      recurrence_period: "DAILY",
      recurrence_end_date: "2026-03-30",
    });

    await demoApi.updateReminder(
      created.items[0],
      { due_date: "2026-03-30" },
      "future",
    );

    expect(
      (await demoApi.search({ text: "DST series" }))
        .sort((left, right) => (left.recurrence_index ?? 0) - (right.recurrence_index ?? 0))
        .map((item) => item.due_date),
    ).toEqual(["2026-03-30", "2026-03-31", "2026-04-01"]);
  });

  it("creates daily occurrences through the inclusive end date, including Sunday", async () => {
    const calendar = (await demoApi.calendars())[0];
    const created = await demoApi.createReminder({
      calendar_id: calendar.id,
      kind: "DAY",
      text: "Daily inclusive series",
      due_date: "2026-08-28",
      due_at: null,
      completed: false,
      tag_ids: [],
      repeat: true,
      recurrence_period: "DAILY",
      recurrence_end_date: "2026-08-31",
    });

    expect(created.items.map((item) => item.due_date)).toEqual([
      "2026-08-28",
      "2026-08-29",
      "2026-08-30",
      "2026-08-31",
    ]);
    expect(created.items.map((item) => item.recurrence_count)).toEqual([4, 4, 4, 4]);
    expect(created.items.map((item) => item.recurrence_end_date)).toEqual([
      "2026-08-31",
      "2026-08-31",
      "2026-08-31",
      "2026-08-31",
    ]);
  });

  it.each([
    ["WEEKDAYS", "2026-08-29", "2026-08-31", ["2026-08-31"]],
    ["MONTHLY", "2026-08-31", "2026-11-01", ["2026-08-31", "2026-09-30", "2026-10-31"]],
  ] as const)("creates inclusive %s occurrences", async (period, start, end, expected) => {
    const calendar = (await demoApi.calendars())[0];
    const created = await demoApi.createReminder({
      calendar_id: calendar.id,
      kind: "DAY",
      text: `${period} inclusive series`,
      due_date: start,
      due_at: null,
      completed: false,
      tag_ids: [],
      repeat: true,
      recurrence_period: period,
      recurrence_end_date: end,
    });

    expect(created.items.map((item) => item.due_date)).toEqual(expected);
  });

  it("generates weekly timed occurrences through the end date at the same local time", async () => {
    const calendar = (await demoApi.calendars())[0];
    const created = await demoApi.createReminder({
      calendar_id: calendar.id,
      kind: "DATETIME",
      text: "Weekly timed series",
      due_date: null,
      due_at: "2026-03-28T08:00:00Z",
      ends_at: "2026-03-28T09:00:00Z",
      completed: false,
      tag_ids: [],
      repeat: true,
      recurrence_period: "WEEKLY",
      recurrence_end_date: "2026-04-11",
    });

    expect(created.items.map((item) => item.due_at)).toEqual([
      "2026-03-28T08:00:00.000Z",
      "2026-04-04T07:00:00.000Z",
      "2026-04-11T07:00:00.000Z",
    ]);
  });

  it("uses the backend earlier offset for a timed recurrence in the fall-back overlap", async () => {
    const calendar = (await demoApi.calendars())[0];
    const created = await demoApi.createReminder({
      calendar_id: calendar.id,
      kind: "DATETIME",
      text: "Fall-back recurrence",
      due_date: null,
      due_at: "2026-10-24T00:30:00Z",
      ends_at: "2026-10-24T02:30:00Z",
      completed: false,
      tag_ids: [],
      repeat: true,
      recurrence_period: "DAILY",
      recurrence_end_date: "2026-10-26",
    });

    expect(created.items.map((item) => item.due_at)).toEqual([
      "2026-10-24T00:30:00.000Z",
      "2026-10-25T00:30:00.000Z",
      "2026-10-26T01:30:00.000Z",
    ]);
  });

  it("provides ends for seeded timed reminders and preserves an explicit overlap offset", async () => {
    const seeded = (await demoApi.search({})).filter((item) => item.kind === "DATETIME");
    expect(seeded.length).toBeGreaterThan(0);
    expect(seeded.every((item) => item.ends_at && Date.parse(item.ends_at) > Date.parse(item.due_at!))).toBe(true);
    const calendar = (await demoApi.calendars())[0];
    const created = await demoApi.createReminder({
      calendar_id: calendar.id, kind: "DATETIME", text: "overlap end", due_date: null,
      due_at: "2026-10-24T21:00:00Z", ends_at: "2026-10-25T01:30:00Z",
      completed: false, tag_ids: [], repeat: false,
    });
    expect(created.items[0].ends_at).toBe("2026-10-25T01:30:00.000Z");
  });

  it.each([undefined, null, "2026-08-25T09:00:00Z", "2026-08-25T08:00:00Z", "invalid", "2026-08-25T10:00:00"]) (
    "rejects a missing or invalid timed end (%s)", async (endsAt) => {
      const calendar = (await demoApi.calendars())[0];
      await expect(demoApi.createReminder({
        calendar_id: calendar.id, kind: "DATETIME", text: "invalid interval", due_date: null,
        due_at: "2026-08-25T09:00:00Z", ends_at: endsAt,
        completed: false, tag_ids: [], repeat: false,
      })).rejects.toMatchObject({ status: 422 });
      expect(await demoApi.search({ text: "invalid interval" })).toEqual([]);
    },
  );

  it("requires paired valid timed updates without changing the saved interval on failure", async () => {
    const calendar = (await demoApi.calendars())[0];
    const { items: [item] } = await demoApi.createReminder({
      calendar_id: calendar.id, kind: "DATETIME", text: "paired interval", due_date: null,
      due_at: "2026-08-25T09:00:00Z", ends_at: "2026-08-25T10:00:00Z",
      completed: false, tag_ids: [], repeat: false,
    });
    for (const payload of [
      { due_at: "2026-08-25T11:00:00Z" },
      { ends_at: "2026-08-25T12:00:00Z" },
      { due_at: null, ends_at: null },
      { due_at: "2026-08-25T11:00:00Z", ends_at: "2026-08-25T11:00:00Z" },
      { due_at: "2026-08-25T11:00:00Z", ends_at: "invalid" },
    ]) {
      await expect(demoApi.updateReminder(item, payload)).rejects.toMatchObject({ status: 422 });
    }
    expect((await demoApi.search({ text: "paired interval" }))[0]).toEqual(item);
    const updated = await demoApi.updateReminder(item, {
      due_at: "2026-08-25T11:00:00Z", ends_at: "2026-08-25T12:30:00Z",
    });
    expect(updated).toMatchObject({ due_at: "2026-08-25T11:00:00.000Z", ends_at: "2026-08-25T12:30:00.000Z" });
  });

  it("rejects an invalid future interval shift without changing any occurrence", async () => {
    const calendar = (await demoApi.calendars())[0];
    const { items } = await demoApi.createReminder({
      calendar_id: calendar.id, kind: "DATETIME", text: "overlap intervals", due_date: null,
      due_at: "2026-10-24T23:30:00Z", ends_at: "2026-10-25T01:30:00Z",
      completed: false, tag_ids: [], repeat: true, recurrence_period: "DAILY",
      recurrence_end_date: "2026-10-26",
    });
    await expect(demoApi.updateReminder(items[0], {
      due_at: "2026-10-24T23:30:00Z", ends_at: "2026-10-25T00:00:00Z",
    }, "future")).rejects.toMatchObject({ status: 422 });
    const stored = await demoApi.search({ text: "overlap intervals" });
    expect(stored).toEqual(items);
  });

  it("generates and shifts both timed interval endpoints for future occurrences", async () => {
    const calendar = (await demoApi.calendars())[0];
    const created = await demoApi.createReminder({
      calendar_id: calendar.id, kind: "DATETIME", text: "interval series", due_date: null,
      due_at: "2026-03-21T08:00:00Z", ends_at: "2026-03-21T09:00:00Z",
      completed: false, tag_ids: [], repeat: true, recurrence_period: "WEEKLY",
      recurrence_end_date: "2026-04-04",
    });
    expect(created.items.map((item) => item.ends_at)).toEqual([
      "2026-03-21T09:00:00.000Z", "2026-03-28T09:00:00.000Z", "2026-04-04T08:00:00.000Z",
    ]);
    await demoApi.updateReminder(created.items[1], {
      due_at: "2026-03-28T09:00:00Z", ends_at: "2026-03-28T10:30:00Z",
    }, "future");
    const items = (await demoApi.search({ text: "interval series" }))
      .sort((a, b) => (a.recurrence_index ?? 0) - (b.recurrence_index ?? 0));
    expect(items.map((item) => [item.due_at, item.ends_at])).toEqual([
      ["2026-03-21T08:00:00.000Z", "2026-03-21T09:00:00.000Z"],
      ["2026-03-28T09:00:00.000Z", "2026-03-28T10:30:00.000Z"],
      ["2026-04-04T08:00:00.000Z", "2026-04-04T09:30:00.000Z"],
    ]);
  });

  it("rejects demo recurrence exceeding 1000 occurrences", async () => {
    const calendar = (await demoApi.calendars())[0];
    await expect(demoApi.createReminder({
      calendar_id: calendar.id,
      kind: "DAY",
      text: "Too many occurrences",
      due_date: "2026-01-01",
      due_at: null,
      completed: false,
      tag_ids: [],
      repeat: true,
      recurrence_period: "DAILY",
      recurrence_end_date: "2029-01-01",
    })).rejects.toThrow("recurrence exceeds 1000 occurrences");
    expect(await demoApi.search({ text: "Too many occurrences" })).toEqual([]);
  });

  it("supports personal/global categories and floating task lifecycle", async () => {
    const calendar = (await demoApi.calendars())[0];
    const originalCategories = await demoApi.categories();
    const category = await demoApi.createCategory("Later");
    expect(await demoApi.updateCategory(category, "Soon")).toMatchObject({ name: "Soon", version: 2 });
    await demoApi.reorderCategories(["missing", category.id], { missing: 1, [category.id]: 1 });
    expect((await demoApi.categories()).find((item) => item.id === category.id)?.position).toBe(1);

    const task = await demoApi.createFloating({
      calendar_id: calendar.id,
      category_id: category.id,
      text: "Floating",
      completed: false,
    });
    expect(await demoApi.floatingTasks([calendar.id])).toContainEqual(task);
    const updated = await demoApi.updateFloating(task, { completed: true });
    expect(updated.version).toBe(2);
    await demoApi.reorderFloating(["missing", task.id], { missing: 1, [task.id]: task.version });
    expect((await demoApi.floatingTasks([calendar.id])).find((item) => item.id === task.id)?.position).toBe(1);
    await demoApi.deleteFloating(task);
    await demoApi.deleteCategory(category);
    expect(await demoApi.categories()).toHaveLength(originalCategories.length);
  });

  it("keeps working when browser storage rejects writes", async () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("quota");
    });
    await expect(demoApi.updatePreferences({ locale: "en" })).resolves.toMatchObject({ locale: "en" });
  });
});
