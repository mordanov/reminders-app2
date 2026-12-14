import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import i18n from "../i18n";
import { readFileSync } from "node:fs";
import { WeekPlanner } from "./WeekPlanner";
import {
  buildWeekColumns,
  moveDayByKeyboard,
  reorderDayByDrag,
  serializeDayColumns,
} from "../lib/planner";
import {
  dayReminder,
  focusTag,
  nextDayReminder,
  ownedCalendar,
  secondDayReminder,
  timedReminder,
} from "../test/fixtures";

describe("weekly planner", () => {
  beforeEach(async () => {
    await i18n.changeLanguage("ru");
  });

  it("lays out seven scrollable day columns and stacks them on mobile", () => {
    const styles = readFileSync("src/styles.css", "utf8");
    const desktopGrid = styles.match(/\.week-grid\s*\{([^}]*)\}/)?.[1];
    expect(desktopGrid).toMatch(/grid-template-columns:\s*repeat\(7,\s*minmax\(\d+px,\s*1fr\)\)/);
    expect(desktopGrid).toMatch(/overflow-x:\s*auto/);
    expect(styles).not.toMatch(/\.week-grid\s*>\s*\.day-column:last-child:nth-child\(odd\)/);
    expect(styles).toMatch(/@media\s*\(max-width:\s*760px\)[\s\S]*?\.week-grid\s*\{[^}]*grid-template-columns:\s*1fr/);
    const rail = styles.match(/\.task-calendar-rail\s*\{([^}]*)\}/)?.[1];
    const railText = styles.match(/\.task-calendar-rail\s*>\s*span\s*\{([^}]*)\}/)?.[1];
    expect(rail).toMatch(/writing-mode:\s*vertical-rl/);
    expect(rail).toMatch(/overflow:\s*hidden/);
    expect(railText).toMatch(/text-overflow:\s*ellipsis/);
  });

  it("builds, serializes, drags, and keyboard-moves day boards", () => {
    const reminders = [secondDayReminder, dayReminder, nextDayReminder, timedReminder];
    const columns = buildWeekColumns("2026-08-24", reminders);
    expect(columns).toHaveLength(7);
    expect(serializeDayColumns(columns)[0].reminder_ids).toEqual([dayReminder.id, secondDayReminder.id]);

    expect(reorderDayByDrag(columns, reminders, dayReminder.id, dayReminder.id)).toBeNull();
    expect(reorderDayByDrag(columns, reminders, "missing", nextDayReminder.id)).toBeNull();
    expect(reorderDayByDrag(columns, reminders, timedReminder.id, nextDayReminder.id)).toBeNull();
    expect(reorderDayByDrag(columns, [{ ...dayReminder, due_date: "2026-09-01" }], dayReminder.id, nextDayReminder.id)).toBeNull();
    expect(reorderDayByDrag(columns, reminders, dayReminder.id, "missing")).toBeNull();

    const withinDay = reorderDayByDrag(columns, reminders, secondDayReminder.id, dayReminder.id)!;
    expect(serializeDayColumns(withinDay)[0].reminder_ids).toEqual([secondDayReminder.id, dayReminder.id]);
    const nextDay = reorderDayByDrag(columns, reminders, dayReminder.id, "day:2026-08-25")!;
    expect(serializeDayColumns(nextDay)[1].reminder_ids).toEqual([nextDayReminder.id, dayReminder.id]);

    expect(moveDayByKeyboard(columns, { ...dayReminder, due_date: "2026-09-01" }, "down")).toBeNull();
    expect(moveDayByKeyboard(columns, dayReminder, "up")).toBeNull();
    expect(moveDayByKeyboard(columns, secondDayReminder, "down")).toBeNull();
    expect(moveDayByKeyboard(columns, dayReminder, "previous")).toBeNull();
    expect(moveDayByKeyboard(columns, { ...dayReminder, id: "missing" }, "down")).toBeNull();
    expect(serializeDayColumns(moveDayByKeyboard(columns, dayReminder, "down")!)[0].reminder_ids).toEqual([
      secondDayReminder.id,
      dayReminder.id,
    ]);
    expect(serializeDayColumns(moveDayByKeyboard(columns, secondDayReminder, "up")!)[0].reminder_ids).toEqual([
      secondDayReminder.id,
      dayReminder.id,
    ]);
    expect(serializeDayColumns(moveDayByKeyboard(columns, nextDayReminder, "previous")!)[0].reminder_ids).toEqual([
      dayReminder.id,
      secondDayReminder.id,
      nextDayReminder.id,
    ]);
    expect(serializeDayColumns(moveDayByKeyboard(columns, nextDayReminder, "next")!)[2].reminder_ids).toEqual([
      nextDayReminder.id,
    ]);
    const saturday = { ...dayReminder, id: "sat", due_date: "2026-08-29" };
    const sunday = { ...dayReminder, id: "sun", due_date: "2026-08-30" };
    const weekend = buildWeekColumns("2026-08-24", [saturday, sunday]);
    expect(serializeDayColumns(moveDayByKeyboard(weekend, saturday, "next")!)[6].reminder_ids).toEqual([sunday.id, saturday.id]);
    expect(moveDayByKeyboard(weekend, sunday, "next")).toBeNull();
  });

  it("uses calendar text color or contrast fallback for the vertical rail", () => {
    const lightCalendar = { ...ownedCalendar, color: "#FFFF00", text_color: "#FFFFFF" };
    const { container } = render(
      <WeekPlanner week="2026-08-24" reminders={[dayReminder]} calendars={[lightCalendar]} tags={[]} locale="en"
        onCreate={vi.fn()} onEdit={vi.fn()} onToggle={vi.fn()} onDelete={vi.fn()} onReorder={vi.fn()} />,
    );
    const rail = container.querySelector(".task-calendar-rail");
    expect((rail as HTMLElement).style.color).toBe("rgb(0, 0, 0)");
  });

  it("orders timed cards by their start time", () => {
    const later = { ...timedReminder, id: "later", text: "Later meeting", due_at: "2026-08-25T11:00:00Z", ends_at: "2026-08-25T12:00:00Z" };
    const earlier = { ...timedReminder, id: "earlier", text: "Earlier meeting", due_at: "2026-08-25T08:00:00Z", ends_at: "2026-08-25T09:00:00Z" };
    const { container } = render(
      <WeekPlanner week="2026-08-24" reminders={[later, earlier]} calendars={[ownedCalendar]} tags={[]} locale="en"
        onCreate={vi.fn()} onEdit={vi.fn()} onToggle={vi.fn()} onDelete={vi.fn()} onReorder={vi.fn()} />,
    );
    const tuesday = container.querySelectorAll(".day-column")[1];
    expect([...tuesday.querySelectorAll(".task-title")].map((title) => title.textContent)).toEqual(["Earlier meeting", "Later meeting"]);
  });

  it("renders day tasks before timed tasks and exposes all accessible actions", async () => {
    const user = userEvent.setup();
    const onCreate = vi.fn();
    const onEdit = vi.fn();
    const onToggle = vi.fn();
    const onDelete = vi.fn();
    const onReorder = vi.fn();
    render(
      <WeekPlanner
        week="2026-08-24"
        reminders={[dayReminder, secondDayReminder, nextDayReminder, timedReminder, { ...dayReminder, id: "sat", due_date: "2026-08-29" }, { ...dayReminder, id: "sun", due_date: "2026-08-30" }]}
        calendars={[ownedCalendar]}
        tags={[focusTag]}
        locale="ru"
        onCreate={onCreate}
        onEdit={onEdit}
        onToggle={onToggle}
        onDelete={onDelete}
        onReorder={onReorder}
      />,
    );

    expect(screen.getAllByRole("article")).toHaveLength(7);
    const nextButtons = screen.getAllByRole("button", { name: "Переместить на следующий день" });
    expect(nextButtons.at(-2)).toBeEnabled();
    expect(nextButtons.at(-1)).toBeDisabled();
    expect(screen.getAllByText("#focus").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Work").some((element) => element.hasAttribute("title"))).toBe(true);
    expect(screen.getByText(/\d{2}:30/)).toBeInTheDocument();
    expect(screen.getByText("11:30–12:30")).toBeInTheDocument();
    const calendarRail = screen.getAllByRole("img", { name: "Work. Мой календарь." })[0];
    expect(calendarRail).toHaveAttribute("title", "Work");

    await user.click(screen.getAllByRole("button", { name: "Выполнено" })[0]);
    await user.click(screen.getAllByRole("button", { name: "Изменить" })[0]);
    await user.click(screen.getAllByRole("button", { name: "Удалить" })[0]);
    expect(onToggle).toHaveBeenCalledWith(dayReminder);
    expect(onEdit).toHaveBeenCalledWith(dayReminder);
    expect(onDelete).toHaveBeenCalledWith(dayReminder);

    await user.click(screen.getAllByRole("button", { name: /Добавить на этот день/ })[0]);
    await user.click(screen.getAllByRole("button", { name: "Переместить ниже" })[0]);
    await user.click(screen.getAllByRole("button", { name: "Переместить выше" })[1]);
    await user.click(screen.getAllByRole("button", { name: "Переместить на следующий день" })[0]);
    await user.click(screen.getAllByRole("button", { name: "Переместить на предыдущий день" })[2]);
    expect(onCreate).toHaveBeenCalledWith("2026-08-24");
    expect(onReorder).toHaveBeenCalledTimes(4);
  });
});
