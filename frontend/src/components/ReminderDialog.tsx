import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { FloppyDisk, Plus, X } from "@phosphor-icons/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { api } from "../api/client";
import {
  isValidDay,
  localDateTimeValue,
  reminderDateKey,
  zonedDateTimeToIso,
} from "../lib/date";
import { ApiError, type Calendar, type Reminder, type ReminderDraft } from "../types";
import { Dialog } from "./Dialog";

type SaveAction = "close" | "keep-open";
type ReminderMutation = { draft: ReminderDraft; action: SaveAction; session: number };

interface ReminderDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  calendars: Calendar[];
  reminders: Reminder[];
  initialDate: string;
  reminder?: Reminder;
  onError: (error: unknown) => void;
}

function dateTimeToIso(value: string, originalIso?: string | null): string {
  return originalIso && localDateTimeValue(originalIso) === value
    ? originalIso
    : zonedDateTimeToIso(value);
}

function initialDraft(calendarId: string, date: string, reminder?: Reminder): ReminderDraft {
  return {
    calendar_id: reminder?.calendar_id ?? calendarId,
    kind: reminder?.kind ?? "DAY",
    text: reminder?.text ?? "",
    due_date: reminder?.due_date ?? date,
    due_at: reminder?.due_at ? localDateTimeValue(reminder.due_at) : `${date}T09:00`,
    ends_at: reminder?.ends_at ? localDateTimeValue(reminder.ends_at) : null,
    completed: reminder?.completed ?? false,
    tag_ids: reminder?.tag_ids ?? [],
    repeat: false,
    recurrence_period: "DAILY",
    recurrence_end_date: null,
  };
}

export function ReminderDialog({
  open,
  onOpenChange,
  calendars,
  reminders,
  initialDate,
  reminder,
  onError,
}: ReminderDialogProps) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const firstCalendar = calendars[0]?.id ?? "";
  const [draft, setDraft] = useState(() => initialDraft(firstCalendar, initialDate, reminder));
  const [tagInput, setTagInput] = useState("");
  const [error, setError] = useState("");
  const [confirmDuplicate, setConfirmDuplicate] = useState(false);
  const [duplicateAction, setDuplicateAction] = useState<SaveAction>("close");
  const [createdReminder, setCreatedReminder] = useState<Reminder>();
  const effectiveReminder = createdReminder ?? reminder;
  const session = useRef(0);

  useLayoutEffect(() => {
    session.current += 1;
    setCreatedReminder(undefined);
  }, [open, reminder, initialDate]);

  useEffect(() => {
    if (open && !createdReminder) {
      setDraft(initialDraft(firstCalendar, initialDate, reminder));
      setTagInput("");
      setError("");
      setConfirmDuplicate(false);
    }
  }, [createdReminder, firstCalendar, initialDate, open, reminder]);

  const tagsQuery = useQuery({
    queryKey: ["tags", draft.calendar_id],
    queryFn: () => api.tags(draft.calendar_id),
    enabled: open && Boolean(draft.calendar_id),
  });
  const tags = tagsQuery.data ?? [];
  const selectedTags = tags.filter((tag) => draft.tag_ids.includes(tag.id));
  const suggestions = tags.filter(
    (tag) =>
      !draft.tag_ids.includes(tag.id) &&
      tag.name.toLocaleLowerCase().includes(tagInput.trim().toLocaleLowerCase()),
  );

  const invalidateReminders = () => Promise.all(
    ["week", "month", "search"].map((key) => queryClient.invalidateQueries({ queryKey: [key] })),
  );
  const handleSaveError = (reason: unknown, { session: requestSession }: ReminderMutation) => {
    if (requestSession !== session.current) return;
    setError(reason instanceof ApiError && reason.detail ? reason.detail : t("genericError"));
    onError(reason);
  };

  const createMutation = useMutation({
    mutationFn: ({ draft: value }: ReminderMutation) => {
      const payload = {
        calendar_id: value.calendar_id,
        kind: value.kind,
        text: value.text,
        due_at: value.kind === "DATETIME" && value.due_at ? dateTimeToIso(value.due_at, effectiveReminder?.due_at) : null,
        ends_at: value.kind === "DATETIME" && value.ends_at ? dateTimeToIso(value.ends_at, effectiveReminder?.ends_at) : null,
        due_date: value.kind === "DAY" ? value.due_date : null,
        completed: value.completed,
        tag_ids: value.tag_ids,
      };
      if (!value.repeat) return api.createReminder({ ...payload, repeat: false });
      if (value.recurrence_period === null || value.recurrence_end_date === null) {
        throw new Error("Recurrence period and end date are required");
      }
      return api.createReminder({
        ...payload,
        repeat: true,
        recurrence_period: value.recurrence_period,
        recurrence_end_date: value.recurrence_end_date,
      });
    },
    onSuccess: async (result, { action, session: requestSession }) => {
      if (requestSession === session.current && action === "keep-open" && result.items[0]) setCreatedReminder(result.items[0]);
      await invalidateReminders();
      if (requestSession === session.current && (action === "close" || !result.items[0])) onOpenChange(false);
    },
    onError: handleSaveError,
  });
  const updateMutation = useMutation({
    mutationFn: ({ draft: value }: ReminderMutation) => {
      const scope = effectiveReminder?.series_id && window.confirm(t("updateSeriesPrompt"))
        ? "future"
        : "single";
      const dateFields = value.kind === "DAY"
        ? { due_date: value.due_date }
        : {
            due_date: null,
            due_at: value.due_at ? dateTimeToIso(value.due_at, effectiveReminder?.due_at) : null,
            ends_at: value.ends_at ? dateTimeToIso(value.ends_at, effectiveReminder?.ends_at) : null,
          };
      return api.updateReminder(effectiveReminder!, {
        calendar_id: value.calendar_id,
        text: value.text,
        completed: value.completed,
        ...dateFields,
        tag_ids:
          value.calendar_id !== effectiveReminder?.calendar_id && value.tag_ids.length === 0
            ? undefined
            : value.tag_ids,
      }, scope);
    },
    onSuccess: async (result, { action, session: requestSession }) => {
      if (requestSession === session.current && action === "keep-open") setCreatedReminder(result);
      await invalidateReminders();
      if (requestSession === session.current && action === "close") onOpenChange(false);
    },
    onError: handleSaveError,
  });
  const createTagMutation = useMutation({
    mutationFn: () => api.createTag(draft.calendar_id, tagInput.trim()),
    onSuccess: async (tag) => {
      setDraft((current) => ({ ...current, tag_ids: [...current.tag_ids, tag.id] }));
      setTagInput("");
      await queryClient.invalidateQueries({ queryKey: ["tags", draft.calendar_id] });
    },
    onError,
  });

  const duplicate = useMemo(() => reminders.some((item) => {
    if (item.id === effectiveReminder?.id || item.calendar_id !== draft.calendar_id) return false;
    const date = draft.kind === "DAY" ? draft.due_date : draft.due_at?.slice(0, 10);
    return item.text.trim().toLocaleLowerCase() === draft.text.trim().toLocaleLowerCase() &&
      reminderDateKey(item) === date;
  }), [draft, effectiveReminder?.id, reminders]);

  const pending = createMutation.isPending || updateMutation.isPending;

  const submit = (allowDuplicate = false, action: SaveAction = "close") => {
    if (!draft.calendar_id || !calendars.some((calendar) => calendar.id === draft.calendar_id)) {
      setError(t("calendarRequired"));
      return;
    }
    if (!draft.text.trim()) {
      setError(t("textRequired"));
      return;
    }
    const date = (draft.kind === "DAY" ? draft.due_date : draft.due_at?.slice(0, 10)) ?? null;
    if (draft.kind === "DATETIME") {
      if (!draft.due_at || !draft.ends_at) {
        setError(t("dateTimeRequired"));
        return;
      }
      let start: number;
      let end: number;
      try {
        start = Date.parse(dateTimeToIso(draft.due_at, effectiveReminder?.due_at));
        end = Date.parse(dateTimeToIso(draft.ends_at, effectiveReminder?.ends_at));
      } catch {
        setError(t("invalidDateTime"));
        return;
      }
      if (end <= start) {
        setError(t("dateTimeOrderError"));
        return;
      }
    }
    if (!isValidDay(date)) {
      setError(t("invalidDate"));
      return;
    }
    if (draft.tag_ids.length > 10) {
      setError(t("tagLimit"));
      return;
    }
    if (!effectiveReminder && draft.repeat) {
      if (
        !draft.recurrence_period ||
        !isValidDay(draft.recurrence_end_date) ||
        draft.recurrence_end_date < date
      ) {
        setError(t("repeatEndDateError"));
        return;
      }
    }
    if (!effectiveReminder && duplicate && !allowDuplicate) {
      setDuplicateAction(action);
      setConfirmDuplicate(true);
      return;
    }
    setError("");
    setConfirmDuplicate(false);
    if (effectiveReminder) updateMutation.mutate({ draft, action, session: session.current });
    else createMutation.mutate({ draft, action, session: session.current });
  };

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={t("reminder")}
      description={effectiveReminder ? t("edit") : t("newReminder")}
      wide
    >
      <form
        className="form-grid"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        {error ? <div className="form-error" role="alert">{error}</div> : null}
        <label className="field field--wide">
          <span>{t("text")}</span>
          <textarea
            autoFocus
            maxLength={2000}
            rows={6}
            value={draft.text}
            onChange={(event) => setDraft({ ...draft, text: event.target.value })}
            aria-describedby="text-count"
          />
          <small id="text-count">{t("charsLeft", { count: 2000 - draft.text.length })}</small>
        </label>
        <label className="field">
          <span>{t("calendar")}</span>
          <select
            value={draft.calendar_id}
            onChange={(event) => setDraft({ ...draft, calendar_id: event.target.value, tag_ids: [] })}
            required
          >
            {calendars.map((calendar) => (
              <option key={calendar.id} value={calendar.id}>{calendar.name}</option>
            ))}
          </select>
        </label>
        <fieldset className="field fieldset">
          <legend>{t("type")}</legend>
          <label className="radio">
            <input
              type="radio"
              name="kind"
              value="DAY"
              checked={draft.kind === "DAY"}
              disabled={Boolean(effectiveReminder)}
              onChange={() => setDraft({ ...draft, kind: "DAY" })}
            />
            {t("dayTask")}
          </label>
          <label className="radio">
            <input
              type="radio"
              name="kind"
              value="DATETIME"
              checked={draft.kind === "DATETIME"}
              disabled={Boolean(effectiveReminder)}
              onChange={() => setDraft({ ...draft, kind: "DATETIME" })}
            />
            {t("timedTask")}
          </label>
        </fieldset>
        {draft.kind === "DAY" ? (
          <label className="field">
            <span>{t("date")}</span>
            <input
              type="date"
              value={draft.due_date ?? ""}
              onChange={(event) => setDraft({ ...draft, due_date: event.target.value })}
              required
            />
          </label>
        ) : (
          <>
            <label className="field">
              <span>{t("dateTimeStart")}</span>
              <input
                type="datetime-local"
                name="dateTimeStart"
                value={draft.due_at ?? ""}
                onChange={(event) => setDraft({ ...draft, due_at: event.target.value })}
                required
              />
            </label>
            <label className="field">
              <span>{t("dateTimeEnd")}</span>
              <input
                type="datetime-local"
                name="dateTimeEnd"
                value={draft.ends_at ?? ""}
                onChange={(event) => setDraft({ ...draft, ends_at: event.target.value })}
                aria-describedby="date-time-help"
                required
              />
              <small id="date-time-help">{t("dateTimeHelp")}</small>
            </label>
          </>
        )}
        {!effectiveReminder ? (
          <>
            <label className="check field--wide">
              <input
                type="checkbox"
                checked={draft.repeat}
                onChange={(event) => setDraft({ ...draft, repeat: event.target.checked })}
              />
              {t("repeat")}
            </label>
            {draft.repeat ? (
              <>
                <label className="field">
                  <span>{t("repeatPeriod")}</span>
                  <select
                    value={draft.recurrence_period ?? "DAILY"}
                    onChange={(event) => setDraft({
                      ...draft,
                      recurrence_period: event.target.value as ReminderDraft["recurrence_period"],
                    })}
                  >
                    <option value="DAILY">{t("repeatDaily")}</option>
                    <option value="WEEKDAYS">{t("repeatWeekdays")}</option>
                    <option value="WEEKLY">{t("repeatWeekly")}</option>
                    <option value="BIWEEKLY">{t("repeatBiweekly")}</option>
                    <option value="MONTHLY">{t("repeatMonthly")}</option>
                  </select>
                </label>
                <label className="field">
                  <span>{t("repeatEndDate")}</span>
                  <input
                    type="date"
                    min={draft.kind === "DAY" ? draft.due_date ?? undefined : draft.due_at?.slice(0, 10)}
                    required
                    value={draft.recurrence_end_date ?? ""}
                    onChange={(event) => setDraft({ ...draft, recurrence_end_date: event.target.value })}
                  />
                </label>
              </>
            ) : null}
          </>
        ) : null}
        <label className="check field--wide">
          <input
            type="checkbox"
            checked={draft.completed}
            onChange={(event) => setDraft({ ...draft, completed: event.target.checked })}
          />
          {t("completed")}
        </label>
        <div className="field field--wide">
          <span>{t("tags")}</span>
          <div className="tag-picker">
            <div className="tag-list">
              {selectedTags.map((tag) => (
                <button
                  type="button"
                  className="tag-chip"
                  key={tag.id}
                  onClick={() => setDraft({ ...draft, tag_ids: draft.tag_ids.filter((id) => id !== tag.id) })}
                >
                  {tag.name}<X aria-hidden="true" />
                </button>
              ))}
            </div>
            <input
              value={tagInput}
              onChange={(event) => setTagInput(event.target.value)}
              placeholder={t("tags")}
              disabled={draft.tag_ids.length >= 10}
              list="tag-suggestions"
            />
            <datalist id="tag-suggestions">
              {suggestions.map((tag) => <option key={tag.id} value={tag.name} />)}
            </datalist>
            {tagInput.trim() ? (
              <div className="tag-suggestions" role="listbox" aria-label={t("tags")}>
                {suggestions.map((tag) => (
                  <button
                    type="button"
                    role="option"
                    aria-selected="false"
                    key={tag.id}
                    onClick={() => {
                      setDraft({ ...draft, tag_ids: [...draft.tag_ids, tag.id] });
                      setTagInput("");
                    }}
                  >
                    {tag.name}
                  </button>
                ))}
                {!tags.some((tag) => tag.name.toLocaleLowerCase() === tagInput.trim().toLocaleLowerCase()) ? (
                  <button
                    type="button"
                    onClick={() => createTagMutation.mutate()}
                    disabled={createTagMutation.isPending || draft.tag_ids.length >= 10}
                  >
                    <Plus aria-hidden="true" /> {t("create")}: {tagInput.trim()}
                  </button>
                ) : null}
              </div>
            ) : null}
          </div>
          <small>{t("tagsHelp")}</small>
        </div>
        {confirmDuplicate ? (
          <div className="duplicate-warning field--wide" role="alert">
            <strong>{t("duplicateTitle")}</strong>
            <span>{t("duplicateBody")}</span>
            <button type="button" className="button button--danger" onClick={() => submit(true, duplicateAction)}>
              {t("confirmDuplicate")}
            </button>
          </div>
        ) : null}
        <div className="dialog-actions field--wide">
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
          <button type="button" className="button button--quiet" onClick={() => onOpenChange(false)}>
            {t("cancel")}
          </button>
          <button
            type="submit"
            className="button button--primary"
            disabled={pending || !calendars.length}
          >
            {pending ? t("loading") : effectiveReminder ? t("save") : t("create")}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
