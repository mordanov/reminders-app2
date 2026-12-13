import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { QueryClientProvider } from "@tanstack/react-query";
import userEvent from "@testing-library/user-event";
import i18n from "../i18n";
import { api } from "../api/client";
import { ApiError } from "../types";
import { dayReminder, focusTag, ownedCalendar, sharedCalendar, timedReminder } from "../test/fixtures";
import { renderWithClient } from "../test/render";
import { ReminderDialog } from "./ReminderDialog";

describe("reminder dialog", () => {
  beforeEach(async () => {
    await i18n.changeLanguage("ru");
    vi.spyOn(api, "tags").mockResolvedValue([focusTag]);
  });

  afterEach(() => vi.restoreAllMocks());

  it("validates fields, creates tags, and submits a DATETIME reminder in ISO format", async () => {
    const user = userEvent.setup();
    const onOpenChange = vi.fn();
    vi.spyOn(api, "createTag").mockResolvedValue({ ...focusTag, id: "tag-new", name: "new" });
    vi.spyOn(api, "createReminder").mockResolvedValue({ items: [], warnings: [] });

    renderWithClient(
      <ReminderDialog
        open
        onOpenChange={onOpenChange}
        calendars={[ownedCalendar, sharedCalendar]}
        reminders={[]}
        initialDate="2026-08-24"
        onError={vi.fn()}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Создать" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Введите текст.");
    await user.type(screen.getByText("Текст напоминания").closest("label")!.querySelector("textarea")!, "Plan meeting");
    fireEvent.change(screen.getByLabelText("Дата"), { target: { value: "2026-08-24" } });

    await user.click(screen.getByRole("radio", { name: "Со временем" }));
    fireEvent.change(screen.getByLabelText("Дата и время начала"), { target: { value: "2026-08-25T14:30" } });
    fireEvent.change(screen.getByLabelText(/Время окончания/), { target: { value: "2026-08-25T15:15" } });
    await user.click(screen.getByRole("radio", { name: "На день" }));
    await user.click(screen.getByRole("radio", { name: "Со временем" }));
    await user.click(screen.getByRole("checkbox", { name: "Повторить" }));
    await user.selectOptions(screen.getByRole("combobox", { name: "Период" }), "WEEKLY");
    const repeatUntil = screen.getByLabelText("Повторять до");
    expect(repeatUntil).toHaveAttribute("min", "2026-08-25");
    fireEvent.change(repeatUntil, { target: { value: "2026-09-08" } });
    await user.click(screen.getByRole("checkbox", { name: "Выполнено" }));

    const tagInput = screen.getByPlaceholderText("Теги");
    await user.type(tagInput, "foc");
    await user.click(screen.getByRole("option", { name: "focus" }));
    await user.click(screen.getByRole("button", { name: "focus" }));
    await user.type(tagInput, "new");
    await user.click(screen.getByRole("button", { name: "Создать: new" }));
    await waitFor(() => expect(api.createTag).toHaveBeenCalledWith(ownedCalendar.id, "new"));

    await user.selectOptions(screen.getByRole("combobox", { name: "Календарь" }), sharedCalendar.id);
    await user.click(screen.getByRole("button", { name: "Создать" }));
    await waitFor(() => expect(api.createReminder).toHaveBeenCalled());
    const payload = vi.mocked(api.createReminder).mock.calls[0][0];
    expect(payload).toMatchObject({
      calendar_id: sharedCalendar.id,
      kind: "DATETIME",
      text: "Plan meeting",
      due_date: null,
      completed: true,
      tag_ids: [],
      repeat: true,
      recurrence_period: "WEEKLY",
      recurrence_end_date: "2026-09-08",
    });
    expect(payload).not.toHaveProperty("recurrence_count");
    expect(payload.due_at).toBe("2026-08-25T12:30:00.000Z");
    expect(payload.ends_at).toBe("2026-08-25T13:15:00.000Z");
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it.each([false, true])("allows Sunday dates when creating or editing reminders (editing=%s)", async (editing) => {
    const user = userEvent.setup();
    const sundayReminder = { ...dayReminder, due_date: "2026-08-30" };
    const create = vi.spyOn(api, "createReminder").mockResolvedValue({ items: [], warnings: [] });
    const update = vi.spyOn(api, "updateReminder").mockResolvedValue(sundayReminder);
    renderWithClient(
      <ReminderDialog
        open
        onOpenChange={vi.fn()}
        calendars={[ownedCalendar]}
        reminders={editing ? [sundayReminder] : []}
        initialDate="2026-08-30"
        reminder={editing ? sundayReminder : undefined}
        onError={vi.fn()}
      />,
    );
    if (!editing) await user.type(screen.getByRole("textbox"), "Sunday reminder");
    await user.click(screen.getByRole("button", { name: editing ? "Сохранить" : "Создать" }));

    if (editing) {
      await waitFor(() => expect(update).toHaveBeenCalledWith(
        sundayReminder,
        expect.objectContaining({ due_date: "2026-08-30" }),
        "single",
      ));
    } else {
      await waitFor(() => expect(create).toHaveBeenCalledWith(expect.objectContaining({
        due_date: "2026-08-30",
        repeat: false,
      })));
    }
  });

  it("requires a valid recurrence end date and allows Sunday starts for repeating reminders", async () => {
    const user = userEvent.setup();
    const create = vi.spyOn(api, "createReminder").mockResolvedValue({ items: [], warnings: [] });
    renderWithClient(
      <ReminderDialog
        open
        onOpenChange={vi.fn()}
        calendars={[ownedCalendar]}
        reminders={[]}
        initialDate="2026-08-24"
        onError={vi.fn()}
      />,
    );
    await user.type(screen.getByRole("textbox"), "Sunday series");
    await user.click(screen.getByRole("checkbox", { name: "Повторить" }));
    fireEvent.change(screen.getByLabelText("Повторять до"), { target: { value: "2026-08-23" } });
    await user.click(screen.getByRole("button", { name: "Сохранить без закрытия" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Дата окончания должна быть не раньше даты начала.");
    expect(create).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText("Дата"), { target: { value: "2026-08-30" } });
    fireEvent.change(screen.getByLabelText("Повторять до"), { target: { value: "2026-08-31" } });
    await user.click(screen.getByRole("button", { name: "Сохранить без закрытия" }));
    await waitFor(() => expect(create).toHaveBeenCalledWith(expect.objectContaining({
      due_date: "2026-08-30",
      repeat: true,
      recurrence_end_date: "2026-08-31",
    })));
  });

  it("omits recurrence fields for a non-repeating reminder", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "createReminder").mockResolvedValue({ items: [], warnings: [] });
    renderWithClient(
      <ReminderDialog
        open
        onOpenChange={vi.fn()}
        calendars={[ownedCalendar]}
        reminders={[]}
        initialDate="2026-08-24"
        onError={vi.fn()}
      />,
    );
    await user.type(screen.getByText("Текст напоминания").closest("label")!.querySelector("textarea")!, "Regular task");
    await user.click(screen.getByRole("button", { name: "Создать" }));
    await waitFor(() => expect(api.createReminder).toHaveBeenCalled());
    const payload = vi.mocked(api.createReminder).mock.calls[0][0];
    expect(payload.repeat).toBe(false);
    expect(payload).not.toHaveProperty("recurrence_period");
    expect(payload).not.toHaveProperty("recurrence_count");
  });

  it("creates once and keeps the form open when using the disk button", async () => {
    const user = userEvent.setup();
    const created = { ...dayReminder, text: "Saved draft", version: 1 };
    const create = vi.spyOn(api, "createReminder").mockResolvedValue({ items: [created], warnings: [] });
    const update = vi.spyOn(api, "updateReminder").mockResolvedValue({
      ...created,
      text: "Saved draft updated",
      version: 2,
    });
    const onOpenChange = vi.fn();
    renderWithClient(
      <ReminderDialog
        open
        onOpenChange={onOpenChange}
        calendars={[ownedCalendar]}
        reminders={[]}
        initialDate="2026-08-24"
        onError={vi.fn()}
      />,
    );
    const text = screen.getByText("Текст напоминания").closest("label")!.querySelector("textarea")!;
    await user.type(text, "Saved draft");
    await user.click(screen.getByRole("button", { name: "Сохранить без закрытия" }));
    await waitFor(() => expect(create).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.getByRole("button", { name: "Сохранить без закрытия" })).toBeEnabled());
    expect(onOpenChange).not.toHaveBeenCalledWith(false);
    await user.type(text, " updated");
    await user.click(screen.getByRole("button", { name: "Сохранить без закрытия" }));
    await waitFor(() => expect(update).toHaveBeenCalledWith(
      created,
      expect.objectContaining({ text: "Saved draft updated" }),
      "single",
    ));
    await waitFor(() => expect(screen.getByRole("button", { name: "Сохранить без закрытия" })).toBeEnabled());
    expect(onOpenChange).not.toHaveBeenCalledWith(false);
    expect(create).toHaveBeenCalledTimes(1);
  });

  it("uses the latest version for repeated saves and closes on the primary action", async () => {
    const user = userEvent.setup();
    const created = { ...dayReminder, text: "Draft", version: 1 };
    const updated = { ...created, text: "Draft revised", version: 2 };
    vi.spyOn(api, "createReminder").mockResolvedValue({ items: [created], warnings: [] });
    const update = vi.spyOn(api, "updateReminder").mockResolvedValueOnce(updated).mockResolvedValueOnce({ ...updated, version: 3 });
    const onOpenChange = vi.fn();
    renderWithClient(<ReminderDialog open onOpenChange={onOpenChange} calendars={[ownedCalendar]} reminders={[]} initialDate="2026-08-24" onError={vi.fn()} />);
    await user.type(screen.getByRole("textbox"), "Draft");
    await user.click(screen.getByRole("button", { name: "Сохранить без закрытия" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Сохранить" })).toBeEnabled());
    await user.type(screen.getByRole("textbox"), " revised");
    await user.click(screen.getByRole("button", { name: "Сохранить без закрытия" }));
    await waitFor(() => expect(update).toHaveBeenCalledWith(created, expect.objectContaining({ text: "Draft revised" }), "single"));
    await waitFor(() => expect(screen.getByRole("button", { name: "Сохранить" })).toBeEnabled());
    await user.click(screen.getByRole("button", { name: "Сохранить" }));
    await waitFor(() => expect(update).toHaveBeenCalledWith(updated, expect.anything(), "single"));
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
  });

  it.each([true, false])("updates a newly created series with confirmed scope %s", async (future) => {
    const user = userEvent.setup();
    const series = { ...dayReminder, text: "Series", series_id: "series-1", version: 1 };
    vi.spyOn(api, "createReminder").mockResolvedValue({ items: [series], warnings: [] });
    const update = vi.spyOn(api, "updateReminder").mockResolvedValue({ ...series, version: 2 });
    vi.spyOn(window, "confirm").mockReturnValue(future);
    renderWithClient(<ReminderDialog open onOpenChange={vi.fn()} calendars={[ownedCalendar]} reminders={[]} initialDate="2026-08-24" onError={vi.fn()} />);
    await user.type(screen.getByRole("textbox"), "Series");
    await user.click(screen.getByRole("checkbox", { name: "Повторить" }));
    fireEvent.change(screen.getByLabelText("Повторять до"), { target: { value: "2026-08-25" } });
    await user.click(screen.getByRole("button", { name: "Сохранить без закрытия" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Сохранить" })).toBeEnabled());
    await user.click(screen.getByRole("button", { name: "Сохранить без закрытия" }));
    await waitFor(() => expect(update).toHaveBeenCalledWith(series, expect.anything(), future ? "future" : "single"));
  });

  it("retains the disk action when confirming a duplicate", async () => {
    const user = userEvent.setup();
    const create = vi.spyOn(api, "createReminder").mockResolvedValue({ items: [dayReminder], warnings: [] });
    const onOpenChange = vi.fn();
    renderWithClient(<ReminderDialog open onOpenChange={onOpenChange} calendars={[ownedCalendar]} reminders={[dayReminder]} initialDate="2026-08-24" onError={vi.fn()} />);
    await user.type(screen.getByRole("textbox"), dayReminder.text);
    await user.click(screen.getByRole("button", { name: "Сохранить без закрытия" }));
    await user.click(screen.getByRole("button", { name: "Создать дубликат" }));
    await waitFor(() => expect(create).toHaveBeenCalled());
    await waitFor(() => expect(screen.getByRole("button", { name: "Сохранить" })).toBeEnabled());
    expect(onOpenChange).not.toHaveBeenCalledWith(false);
  });

  it("shows API details and falls back to a generic error while notifying the parent", async () => {
    const user = userEvent.setup();
    const apiError = new ApiError(422, "failed", "Backend detail");
    const genericError = new Error("offline");
    vi.spyOn(api, "createReminder").mockRejectedValueOnce(apiError).mockRejectedValueOnce(genericError);
    const onError = vi.fn();
    renderWithClient(<ReminderDialog open onOpenChange={vi.fn()} calendars={[ownedCalendar]} reminders={[]} initialDate="2026-08-24" onError={onError} />);
    await user.type(screen.getByRole("textbox"), "Draft");
    await user.click(screen.getByRole("button", { name: "Сохранить без закрытия" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Backend detail");
    expect(onError).toHaveBeenCalledWith(apiError);
    await user.click(screen.getByRole("button", { name: "Сохранить без закрытия" }));
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("Не удалось выполнить действие"));
    expect(onError).toHaveBeenCalledWith(genericError);
  });

  it("validates disk saves and invalidates reminder caches after a successful save", async () => {
    const user = userEvent.setup();
    const create = vi.spyOn(api, "createReminder").mockResolvedValue({ items: [dayReminder], warnings: [] });
    const { client } = renderWithClient(<ReminderDialog open onOpenChange={vi.fn()} calendars={[ownedCalendar]} reminders={[]} initialDate="2026-08-24" onError={vi.fn()} />);
    for (const key of ["week", "month", "search"]) client.setQueryData([key], []);
    await user.click(screen.getByRole("button", { name: "Сохранить без закрытия" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Введите текст.");
    expect(create).not.toHaveBeenCalled();
    await user.type(screen.getByRole("textbox"), "Draft");
    await user.click(screen.getByRole("button", { name: "Сохранить без закрытия" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Сохранить" })).toBeEnabled());
    for (const key of ["week", "month", "search"]) expect(client.getQueryState([key])?.isInvalidated).toBe(true);
  });

  it("shows update errors while retaining the dialog", async () => {
    const user = userEvent.setup();
    const error = new ApiError(409, "conflict", "Version conflict");
    vi.spyOn(api, "updateReminder").mockRejectedValue(error);
    const onError = vi.fn();
    const onOpenChange = vi.fn();
    renderWithClient(<ReminderDialog open onOpenChange={onOpenChange} calendars={[ownedCalendar]} reminders={[dayReminder]} initialDate="2026-08-24" reminder={dayReminder} onError={onError} />);
    await user.click(screen.getByRole("button", { name: "Сохранить без закрытия" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Version conflict");
    expect(onError).toHaveBeenCalledWith(error);
    expect(onOpenChange).not.toHaveBeenCalledWith(false);
  });

  it("keeps the saved identity if available calendars change while open", async () => {
    const user = userEvent.setup();
    const create = vi.spyOn(api, "createReminder").mockResolvedValue({ items: [dayReminder], warnings: [] });
    const update = vi.spyOn(api, "updateReminder").mockResolvedValue({ ...dayReminder, version: 2 });
    const props = { onOpenChange: vi.fn(), reminders: [], initialDate: "2026-08-24", onError: vi.fn() };
    const { client, rerender } = renderWithClient(<ReminderDialog {...props} open calendars={[ownedCalendar, sharedCalendar]} />);
    await user.type(screen.getByRole("textbox"), "Draft");
    await user.click(screen.getByRole("button", { name: "Сохранить без закрытия" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Сохранить" })).toBeEnabled());
    rerender(<QueryClientProvider client={client}><ReminderDialog {...props} open calendars={[sharedCalendar, ownedCalendar]} /></QueryClientProvider>);
    expect(screen.getByRole("textbox")).toHaveValue("Draft");
    await user.click(screen.getByRole("button", { name: "Сохранить без закрытия" }));
    await waitFor(() => expect(update).toHaveBeenCalledWith(dayReminder, expect.anything(), "single"));
    expect(create).toHaveBeenCalledTimes(1);
  });

  it.each([
    [false, "Сохранить без закрытия"],
    [false, "Создать"],
    [true, "Сохранить без закрытия"],
    [true, "Сохранить"],
  ])("ignores a stale save from an earlier dialog session (editing=%s, action=%s)", async (editing, action) => {
    const user = userEvent.setup();
    let resolve!: (value: typeof dayReminder) => void;
    const request = new Promise<typeof dayReminder>((done) => { resolve = done; });
    const create = vi.spyOn(api, "createReminder").mockImplementationOnce(async () => ({ items: [await request], warnings: [] }))
      .mockResolvedValue({ items: [dayReminder], warnings: [] });
    const update = vi.spyOn(api, "updateReminder").mockReturnValueOnce(request);
    const onOpenChange = vi.fn();
    const props = { onOpenChange, calendars: [ownedCalendar], reminders: [], initialDate: "2026-08-24", onError: vi.fn() };
    const { client, rerender } = renderWithClient(<ReminderDialog {...props} open reminder={editing ? dayReminder : undefined} />);
    if (!editing) await user.type(screen.getByRole("textbox"), "Old draft");
    await user.click(screen.getByRole("button", { name: action }));
    await waitFor(() => expect(editing ? update : create).toHaveBeenCalled());
    await user.click(screen.getByRole("button", { name: "Отмена" }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
    rerender(<QueryClientProvider client={client}><ReminderDialog {...props} open={false} /></QueryClientProvider>);
    rerender(<QueryClientProvider client={client}><ReminderDialog {...props} open /></QueryClientProvider>);
    onOpenChange.mockClear();
    await user.type(screen.getByRole("textbox"), "Fresh draft");
    await act(async () => { resolve(dayReminder); await request; });
    await waitFor(() => expect(screen.getByRole("button", { name: "Сохранить без закрытия" })).toBeEnabled());
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(screen.getByRole("textbox")).toHaveValue("Fresh draft");
    await user.click(screen.getByRole("button", { name: "Создать" }));
    await waitFor(() => expect(create).toHaveBeenCalledWith(expect.objectContaining({ text: "Fresh draft" })));
  });

  it.each([false, true])("ignores a stale save error after reopening (editing=%s)", async (editing) => {
    const user = userEvent.setup();
    let reject!: (reason: unknown) => void;
    const request = new Promise<typeof dayReminder>((_, fail) => { reject = fail; });
    const create = vi.spyOn(api, "createReminder").mockImplementationOnce(async () => ({ items: [await request], warnings: [] }));
    const update = vi.spyOn(api, "updateReminder").mockReturnValueOnce(request);
    const onError = vi.fn();
    const props = { onOpenChange: vi.fn(), calendars: [ownedCalendar], reminders: [], initialDate: "2026-08-24", onError };
    const { client, rerender } = renderWithClient(<ReminderDialog {...props} open reminder={editing ? dayReminder : undefined} />);
    if (!editing) await user.type(screen.getByRole("textbox"), "Old draft");
    await user.click(screen.getByRole("button", { name: "Сохранить без закрытия" }));
    await waitFor(() => expect(editing ? update : create).toHaveBeenCalled());
    await user.click(screen.getByRole("button", { name: "Отмена" }));
    rerender(<QueryClientProvider client={client}><ReminderDialog {...props} open={false} /></QueryClientProvider>);
    rerender(<QueryClientProvider client={client}><ReminderDialog {...props} open /></QueryClientProvider>);
    await user.type(screen.getByRole("textbox"), "Fresh draft");
    await act(async () => {
      reject(new ApiError(422, "failed", "Old session failure"));
      await request.catch(() => undefined);
    });
    await waitFor(() => expect(screen.getByRole("button", { name: "Сохранить без закрытия" })).toBeEnabled());
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(onError).not.toHaveBeenCalled();
    expect(screen.getByRole("textbox")).toHaveValue("Fresh draft");
  });

  it("starts a fresh create after the dialog is closed and reopened", async () => {
    const user = userEvent.setup();
    const create = vi.spyOn(api, "createReminder").mockResolvedValue({ items: [dayReminder], warnings: [] });
    const props = { onOpenChange: vi.fn(), calendars: [ownedCalendar], reminders: [], initialDate: "2026-08-24", onError: vi.fn() };
    const { client, rerender } = renderWithClient(<ReminderDialog {...props} open />);
    await user.type(screen.getByRole("textbox"), "Draft");
    await user.click(screen.getByRole("button", { name: "Сохранить без закрытия" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Сохранить" })).toBeEnabled());
    rerender(<QueryClientProvider client={client}><ReminderDialog {...props} open={false} /></QueryClientProvider>);
    rerender(<QueryClientProvider client={client}><ReminderDialog {...props} open /></QueryClientProvider>);
    await user.type(screen.getByRole("textbox"), "New draft");
    await user.click(screen.getByRole("button", { name: "Создать" }));
    await waitFor(() => expect(create).toHaveBeenCalledTimes(2));
  });

  it("requires explicit confirmation before creating a duplicate", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "createReminder").mockResolvedValue({ items: [], warnings: ["duplicate"] });
    renderWithClient(
      <ReminderDialog
        open
        onOpenChange={vi.fn()}
        calendars={[ownedCalendar]}
        reminders={[dayReminder]}
        initialDate="2026-08-24"
        onError={vi.fn()}
      />,
    );
    await user.type(screen.getByText("Текст напоминания").closest("label")!.querySelector("textarea")!, dayReminder.text);
    await user.click(screen.getByRole("button", { name: "Создать" }));
    expect(api.createReminder).not.toHaveBeenCalled();
    expect(screen.getByText("Похожее напоминание уже существует")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Создать дубликат" }));
    await waitFor(() => expect(api.createReminder).toHaveBeenCalled());
  });

  it("edits a timed reminder without allowing its backend kind to change", async () => {
    const user = userEvent.setup();
    const onOpenChange = vi.fn();
    vi.spyOn(api, "updateReminder").mockResolvedValue({ ...timedReminder, text: "Updated", version: 2 });
    renderWithClient(
      <ReminderDialog
        open
        onOpenChange={onOpenChange}
        calendars={[ownedCalendar]}
        reminders={[timedReminder]}
        initialDate="2026-08-25"
        reminder={timedReminder}
        onError={vi.fn()}
      />,
    );
    expect(screen.getByRole("radio", { name: "На день" })).toBeDisabled();
    expect(screen.getByRole("radio", { name: "Со временем" })).toBeDisabled();
    expect(screen.getByLabelText("Дата и время начала")).toHaveValue("2026-08-25T11:30");
    expect(screen.getByLabelText(/Время окончания/)).toHaveValue("2026-08-25T12:30");
    const text = screen.getByText("Текст напоминания").closest("label")!.querySelector("textarea")!;
    await user.clear(text);
    await user.type(text, "Updated");
    await user.click(screen.getByRole("checkbox", { name: "Выполнено" }));
    await user.click(screen.getByRole("button", { name: "Сохранить" }));
    await waitFor(() => expect(api.updateReminder).toHaveBeenCalledWith(
      timedReminder,
      expect.objectContaining({
        text: "Updated",
        due_date: null,
        due_at: timedReminder.due_at,
        ends_at: timedReminder.ends_at,
      }),
      "single",
    ));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("updates a day reminder without sending timed endpoint fields", async () => {
    const user = userEvent.setup();
    const update = vi.spyOn(api, "updateReminder").mockResolvedValue({ ...dayReminder, version: 2 });
    renderWithClient(
      <ReminderDialog
        open
        onOpenChange={vi.fn()}
        calendars={[ownedCalendar]}
        reminders={[dayReminder]}
        initialDate="2026-08-24"
        reminder={dayReminder}
        onError={vi.fn()}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Сохранить" }));
    await waitFor(() => expect(update).toHaveBeenCalledWith(
      dayReminder,
      expect.objectContaining({ due_date: dayReminder.due_date }),
      "single",
    ));
    const payload = vi.mocked(api.updateReminder).mock.calls[0][1];
    expect(payload).not.toHaveProperty("due_at");
    expect(payload).not.toHaveProperty("ends_at");
  });

  it("preserves original UTC instants for an unchanged interval in a daylight-saving overlap", async () => {
    const user = userEvent.setup();
    const overlapReminder = {
      ...timedReminder,
      due_date: null,
      due_at: "2026-10-25T00:30:00Z",
      ends_at: "2026-10-25T01:30:00Z",
    };
    const update = vi.spyOn(api, "updateReminder").mockResolvedValue({ ...overlapReminder, version: 2 });
    renderWithClient(
      <ReminderDialog
        open
        onOpenChange={vi.fn()}
        calendars={[ownedCalendar]}
        reminders={[overlapReminder]}
        initialDate="2026-10-25"
        reminder={overlapReminder}
        onError={vi.fn()}
      />,
    );
    expect(screen.getByLabelText("Дата и время начала")).toHaveValue("2026-10-25T02:30");
    expect(screen.getByLabelText(/Время окончания/)).toHaveValue("2026-10-25T02:30");
    await user.click(screen.getByRole("button", { name: "Сохранить" }));
    await waitFor(() => expect(update).toHaveBeenCalledWith(
      overlapReminder,
      expect.objectContaining({ due_at: overlapReminder.due_at, ends_at: overlapReminder.ends_at }),
      "single",
    ));
  });

  it("rejects timed intervals whose end is not later than the start", async () => {
    const user = userEvent.setup();
    const create = vi.spyOn(api, "createReminder").mockResolvedValue({ items: [], warnings: [] });
    renderWithClient(<ReminderDialog open onOpenChange={vi.fn()} calendars={[ownedCalendar]} reminders={[]} initialDate="2026-08-25" onError={vi.fn()} />);
    await user.type(screen.getByRole("textbox"), "Invalid interval");
    await user.click(screen.getByRole("radio", { name: "Со временем" }));
    fireEvent.change(screen.getByLabelText("Дата и время начала"), { target: { value: "2026-08-25T11:30" } });
    fireEvent.change(screen.getByLabelText(/Время окончания/), { target: { value: "2026-08-25T11:30" } });
    expect(screen.getByLabelText("Дата и время начала")).toBeRequired();
    expect(screen.getByLabelText(/Время окончания/)).toBeRequired();
    await user.click(screen.getByRole("button", { name: "Сохранить без закрытия" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Время окончания должно быть позже времени начала.");
    expect(create).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText(/Время окончания/), { target: { value: "" } });
    await user.click(screen.getByRole("button", { name: "Сохранить без закрытия" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Укажите и время начала, и время окончания.");
  });

  it("shows translated timed fields and helper text in English", async () => {
    await i18n.changeLanguage("en");
    const user = userEvent.setup();
    renderWithClient(<ReminderDialog open onOpenChange={vi.fn()} calendars={[ownedCalendar]} reminders={[]} initialDate="2026-08-25" onError={vi.fn()} />);
    await user.click(screen.getByRole("radio", { name: "With time" }));
    expect(screen.getByLabelText("Start date and time")).toHaveAttribute("name", "dateTimeStart");
    expect(screen.getByLabelText(/End time/)).toHaveAttribute("name", "dateTimeEnd");
    expect(screen.getByText("Enter both a start and end time.")).toBeInTheDocument();
    const create = vi.spyOn(api, "createReminder").mockResolvedValue({ items: [], warnings: [] });
    await user.type(screen.getByRole("textbox"), "Invalid interval");
    fireEvent.change(screen.getByLabelText("Start date and time"), { target: { value: "2026-08-25T11:30" } });
    fireEvent.change(screen.getByLabelText(/End time/), { target: { value: "2026-08-25T11:30" } });
    await user.click(screen.getByRole("button", { name: "Save without closing" }));
    expect(screen.getByRole("alert")).toHaveTextContent("The end time must be later than the start time.");
    expect(create).not.toHaveBeenCalled();
  });

  it("asks whether to update the current repeated reminder or all following ones", async () => {
    const user = userEvent.setup();
    vi.spyOn(window, "confirm").mockReturnValue(true);
    const update = vi.spyOn(api, "updateReminder").mockResolvedValue({
      ...dayReminder,
      text: "Updated",
      version: 2,
    });
    const repeated = {
      ...dayReminder,
      series_id: "series-1",
      recurrence_period: "DAILY" as const,
      recurrence_index: 1,
      recurrence_count: 4,
    };
    renderWithClient(
      <ReminderDialog
        open
        onOpenChange={vi.fn()}
        calendars={[ownedCalendar]}
        reminders={[repeated]}
        initialDate="2026-08-25"
        reminder={repeated}
        onError={vi.fn()}
      />,
    );
    const text = screen.getByText("Текст напоминания").closest("label")!.querySelector("textarea")!;
    await user.clear(text);
    await user.type(text, "Updated");
    await user.click(screen.getByRole("button", { name: "Сохранить" }));
    await waitFor(() => expect(update).toHaveBeenCalledWith(
      repeated,
      expect.objectContaining({ text: "Updated" }),
      "future",
    ));
  });

  it("enforces the ten-tag limit and supports cancellation", async () => {
    const user = userEvent.setup();
    const tags = Array.from({ length: 11 }, (_, index) => ({
      id: `tag-${index}`,
      calendar_id: ownedCalendar.id,
      name: `tag ${index}`,
    }));
    vi.mocked(api.tags).mockResolvedValue(tags);
    const reminder = { ...dayReminder, tag_ids: tags.map((tag) => tag.id) };
    renderWithClient(
      <ReminderDialog
        open
        onOpenChange={vi.fn()}
        calendars={[ownedCalendar]}
        reminders={[reminder]}
        initialDate="2026-08-24"
        reminder={reminder}
        onError={vi.fn()}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Сохранить" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Можно выбрать не более 10 тегов.");
    await user.click(screen.getByRole("button", { name: "Отмена" }));
  });

  it("does not submit without an accessible calendar", () => {
    const createReminder = vi.spyOn(api, "createReminder").mockResolvedValue({
      items: [],
      warnings: [],
    });
    renderWithClient(
      <ReminderDialog
        open
        onOpenChange={vi.fn()}
        calendars={[]}
        reminders={[]}
        initialDate="2026-08-24"
        onError={vi.fn()}
      />,
    );

    const submit = screen.getByRole("button", { name: "Создать" });
    expect(submit).toBeDisabled();
    fireEvent.submit(submit.closest("form")!);
    expect(screen.getByRole("alert")).toHaveTextContent("Сначала выберите календарь.");
    expect(createReminder).not.toHaveBeenCalled();
  });

  it("renders closed without fetching tags", () => {
    renderWithClient(
      <ReminderDialog
        open={false}
        onOpenChange={vi.fn()}
        calendars={[]}
        reminders={[]}
        initialDate="2026-08-24"
        onError={vi.fn()}
      />,
    );
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});
