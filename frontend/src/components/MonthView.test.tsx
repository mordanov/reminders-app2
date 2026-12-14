import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import "../i18n";
import { MonthView } from "./MonthView";
import type { Reminder } from "../types";

const reminder: Reminder = {
  id: "rem-1",
  calendar_id: "cal-1",
  kind: "DAY",
  text: "September task",
  due_date: "2026-09-07",
  due_at: null,
  ends_at: null,
  day_order: 0,
  completed: false,
  recurrence_end_date: null,
  version: 1,
  tag_ids: [],
  created_at: "2026-09-01T00:00:00Z",
};

describe("MonthView", () => {
  it("renders 7 weekday header columns", () => {
    const { container } = render(
      <MonthView month="2026-09" reminders={[]} calendars={[]} locale="ru" onDayClick={vi.fn()} />,
    );
    expect(container.querySelectorAll(".month-view-weekday")).toHaveLength(7);
  });

  it("renders day cells for all dates in September 2026", () => {
    render(
      <MonthView month="2026-09" reminders={[]} calendars={[]} locale="ru" onDayClick={vi.fn()} />,
    );
    // September 7 is inside the month — its button should exist
    expect(screen.getByRole("button", { name: /2026-09-07/ })).toBeInTheDocument();
  });

  it("shows a reminder text in its day cell", () => {
    render(
      <MonthView month="2026-09" reminders={[reminder]} calendars={[]} locale="ru" onDayClick={vi.fn()} />,
    );
    expect(screen.getByText("September task")).toBeInTheDocument();
  });

  it("sorts timed intervals by start before limiting the visible month events", () => {
    const timed = [5, 4, 3, 2, 1].map((hour) => ({
      ...reminder,
      id: `timed-${hour}`,
      kind: "DATETIME" as const,
      due_date: null,
      due_at: `2026-09-07T${String(hour + 8).padStart(2, "0")}:00:00Z`,
      ends_at: `2026-09-07T${String(hour + 9).padStart(2, "0")}:00:00Z`,
      text: `Meeting ${hour}`,
    }));
    const { container } = render(
      <MonthView month="2026-09" reminders={timed} calendars={[]} locale="en" onDayClick={vi.fn()} />,
    );
    const events = [...container.querySelectorAll(".month-event")];
    expect(events.map((event) => event.querySelector(".month-event-text")?.textContent)).toEqual([
      "Meeting 1", "Meeting 2", "Meeting 3", "Meeting 4",
    ]);
    expect(events[0]).toHaveTextContent("11:00–12:00");
    expect(container.querySelector(".month-event-more")).toHaveTextContent("+1");
  });

  it("calls onDayClick with the correct date key when a day is clicked", async () => {
    const user = userEvent.setup();
    const onDayClick = vi.fn();
    render(
      <MonthView month="2026-09" reminders={[]} calendars={[]} locale="ru" onDayClick={onDayClick} />,
    );
    await user.click(screen.getByRole("button", { name: /2026-09-15/ }));
    expect(onDayClick).toHaveBeenCalledWith("2026-09-15");
  });
});
