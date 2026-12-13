# Reminder Save and Disk Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Restore normal reminder creation and add a save-without-closing action.

**Architecture:** Normalize create payloads at the dialog/API boundary, keep both save modes on one mutation path, and promote a newly created reminder into edit mode inside the still-open dialog.

**Tech Stack:** React, TypeScript, TanStack Query, Vitest, Testing Library.

---

### Task 1: Cover the non-repeat payload regression

**Files:**
- Modify: `frontend/src/components/ReminderDialog.test.tsx`

- [ ] **Step 1: Add a failing request-shape test**

```tsx
it("omits recurrence fields for a non-repeating reminder", async () => {
  const user = userEvent.setup();
  const create = vi.spyOn(api, "createReminder").mockResolvedValue({ items: [], warnings: [] });
  renderWithClient(
    <ReminderDialog open onOpenChange={vi.fn()} calendars={[ownedCalendar]}
      reminders={[]} initialDate="2026-08-24" onError={vi.fn()} />,
  );
  await user.type(
    screen.getByText("Текст напоминания").closest("label")!.querySelector("textarea")!,
    "Regular task",
  );
  await user.click(screen.getByRole("button", { name: "Создать" }));
  await waitFor(() => expect(create).toHaveBeenCalled());
  expect(create.mock.calls[0][0]).not.toHaveProperty("recurrence_period");
  expect(create.mock.calls[0][0]).not.toHaveProperty("recurrence_count");
});
```

- [ ] **Step 2: Run the test and verify it fails**

Run: `cd frontend && npm test -- --run src/components/ReminderDialog.test.tsx`
Expected: FAIL because the current payload contains recurrence defaults.

- [ ] **Step 3: Normalize the create payload**

In `frontend/src/components/ReminderDialog.tsx`, construct:

```ts
const recurrence = value.repeat
  ? {
      recurrence_period: value.recurrence_period,
      recurrence_count: value.recurrence_count,
    }
  : {};

return api.createReminder({
  calendar_id: value.calendar_id,
  kind: value.kind,
  text: value.text,
  completed: value.completed,
  tag_ids: value.tag_ids,
  due_at: value.kind === "DATETIME" ? zonedDateTimeToIso(value.due_at!) : null,
  due_date: value.kind === "DAY" ? value.due_date : null,
  repeat: value.repeat,
  ...recurrence,
});
```

- [ ] **Step 4: Run the component test**

Run: `cd frontend && npm test -- --run src/components/ReminderDialog.test.tsx`
Expected: PASS.

### Task 2: Define save-without-closing behavior

**Files:**
- Modify: `frontend/src/components/ReminderDialog.test.tsx`

- [ ] **Step 1: Add the first failing disk-save test**

```tsx
it("creates once and keeps the form open when using the disk button", async () => {
  const user = userEvent.setup();
  const created = { ...dayReminder, text: "Saved draft", version: 1 };
  const create = vi.spyOn(api, "createReminder").mockResolvedValue({
    items: [created],
    warnings: [],
  });
  vi.spyOn(api, "updateReminder").mockResolvedValue({
    ...created,
    text: "Saved draft updated",
    version: 2,
  });
  const onOpenChange = vi.fn();
  renderWithClient(
    <ReminderDialog open onOpenChange={onOpenChange} calendars={[ownedCalendar]}
      reminders={[]} initialDate="2026-08-24" onError={vi.fn()} />,
  );
  await user.type(screen.getByRole("textbox"), "Saved draft");
  await user.click(screen.getByRole("button", { name: "Сохранить без закрытия" }));
  await waitFor(() => expect(create).toHaveBeenCalledTimes(1));
  expect(onOpenChange).not.toHaveBeenCalledWith(false);
  await user.type(screen.getByRole("textbox"), " updated");
  await user.click(screen.getByRole("button", { name: "Сохранить без закрытия" }));
  await waitFor(() => expect(api.updateReminder).toHaveBeenCalled());
  expect(create).toHaveBeenCalledTimes(1);
});
```

- [ ] **Step 2: Run it and verify failure**

Run: `cd frontend && npm test -- --run src/components/ReminderDialog.test.tsx`
Expected: FAIL because the disk button is absent.

### Task 3: Implement the disk action

**Files:**
- Modify: `frontend/src/components/ReminderDialog.tsx`
- Modify: `frontend/src/i18n.ts`

- [ ] **Step 1: Add a save-mode parameter to submission**

```ts
type SaveAction = "close" | "keep-open";

type ReminderMutation = {
  draft: ReminderDraft;
  action: SaveAction;
};

const submit = (allowDuplicate = false, action: SaveAction = "close") => {
  // Keep all current validation before this branch.
  if (effectiveReminder) {
    updateMutation.mutate({ draft, action });
  } else {
    createMutation.mutate({ draft, action });
  }
};
```

- [ ] **Step 2: Store a created reminder locally**

```ts
const [createdReminder, setCreatedReminder] = useState<Reminder | undefined>();
const effectiveReminder = reminder ?? createdReminder;
```

On create success:

```ts
await queryClient.invalidateQueries({ queryKey: ["week"] });
if (action === "keep-open" && result.items[0]) {
  setCreatedReminder(result.items[0]);
  return;
}
onOpenChange(false);
```

Reset `createdReminder` when opening a fresh create dialog.

Both mutations accept `ReminderMutation`; creation returns
`{ items, warnings }`, while update returns the updated `Reminder`.

- [ ] **Step 3: Add the left footer action**

```tsx
<button
  type="button"
  className="icon-button reminder-save-keep-open"
  aria-label={t("saveWithoutClosing")}
  title={t("saveWithoutClosing")}
  disabled={pending || !calendars.length}
  onClick={() => submit(false, "keep-open")}
>
  <FloppyDisk aria-hidden="true" />
</button>
```

Use CSS flex alignment in `.dialog-actions` so this button remains on the left and
the existing actions remain right-aligned.

- [ ] **Step 4: Use server error detail**

In the mutation error handlers, call `onError` and set `error` from `ApiError.detail`
when present; otherwise use `t("genericError")`.

- [ ] **Step 5: Run tests and type checks**

Run: `cd frontend && npm test -- --run src/components/ReminderDialog.test.tsx`
Expected: all ReminderDialog tests pass.

Run: `cd frontend && npm run typecheck && npm run lint`
Expected: exit 0.

- [ ] **Step 6: Commit**

Run:

```bash
git add frontend/src/components/ReminderDialog.tsx frontend/src/components/ReminderDialog.test.tsx frontend/src/i18n.ts frontend/src/styles.css
git commit -m "fix: restore reminder saves and add disk action"
```

