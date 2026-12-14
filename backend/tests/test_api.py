from __future__ import annotations

import uuid
from datetime import UTC, date, datetime, timedelta
from typing import Any, cast
from zoneinfo import ZoneInfo

import pytest
from httpx import AsyncClient
from pydantic import ValidationError

from app.schemas import ReminderCreate


async def create_calendar(
    client: AsyncClient, headers: dict[str, str], name: str = "Work"
) -> dict[str, Any]:
    response = await client.post(
        "/api/calendars", headers=headers, json={"name": name, "color": "#FFFFFF"}
    )
    assert response.status_code == 201, response.text
    return cast(dict[str, Any], response.json())


def utc_instant(value: str) -> datetime:
    parsed = datetime.fromisoformat(value)
    assert parsed.utcoffset() is not None, f"timestamp must include a UTC offset: {value}"
    return parsed.astimezone(UTC)


async def test_timed_reminder_persists_supplied_end_on_create_and_update(
    client: AsyncClient, alice_headers: dict[str, str]
) -> None:
    calendar = await create_calendar(client, alice_headers)
    created = await client.post(
        "/api/reminders",
        headers=alice_headers,
        json={
            "calendar_id": calendar["id"],
            "kind": "DATETIME",
            "text": "Timed task",
            "due_at": "2026-08-25T09:00:00Z",
            "ends_at": "2026-08-25T10:00:00Z",
        },
    )
    assert created.status_code == 201, created.text
    item = created.json()["items"][0]
    assert item["ends_at"] is not None
    assert utc_instant(item["ends_at"]) == datetime(2026, 8, 25, 10, tzinfo=UTC)

    updated = await client.patch(
        f"/api/reminders/{item['id']}",
        headers=alice_headers,
        json={
            "version": item["version"],
            "due_at": "2026-08-25T09:00:00Z",
            "ends_at": "2026-08-25T11:30:00Z",
        },
    )
    assert updated.status_code == 200, updated.text
    item = updated.json()
    assert item["ends_at"] is not None
    assert utc_instant(item["ends_at"]) == datetime(2026, 8, 25, 11, 30, tzinfo=UTC)

    unchanged = await client.patch(
        f"/api/reminders/{item['id']}",
        headers=alice_headers,
        json={"version": item["version"], "text": "Updated task"},
    )
    assert unchanged.status_code == 200, unchanged.text
    assert utc_instant(unchanged.json()["ends_at"]) == datetime(2026, 8, 25, 11, 30, tzinfo=UTC)


async def test_datetime_create_requires_actionable_end_time(
    client: AsyncClient, alice_headers: dict[str, str]
) -> None:
    calendar = await create_calendar(client, alice_headers)
    response = await client.post(
        "/api/reminders",
        headers=alice_headers,
        json={
            "calendar_id": calendar["id"],
            "kind": "DATETIME",
            "text": "missing end",
            "due_at": "2026-08-25T10:00:00+02:00",
        },
    )
    assert response.status_code == 422, response.text
    detail = str(response.json()["detail"]).lower()
    assert "end" in detail and ("requir" in detail or "after" in detail)


@pytest.mark.parametrize("ends_at", ["2026-08-25T10:00:00+02:00", "2026-08-25T09:00:00+02:00"])
async def test_datetime_create_rejects_end_not_after_start(
    client: AsyncClient, alice_headers: dict[str, str], ends_at: str
) -> None:
    calendar = await create_calendar(client, alice_headers)
    response = await client.post(
        "/api/reminders",
        headers=alice_headers,
        json={
            "calendar_id": calendar["id"],
            "kind": "DATETIME",
            "text": "invalid interval",
            "due_at": "2026-08-25T10:00:00+02:00",
            "ends_at": ends_at,
        },
    )
    assert response.status_code == 422, response.text


async def test_datetime_create_normalizes_valid_interval(
    client: AsyncClient, alice_headers: dict[str, str]
) -> None:
    calendar = await create_calendar(client, alice_headers)
    response = await client.post(
        "/api/reminders",
        headers=alice_headers,
        json={
            "calendar_id": calendar["id"],
            "kind": "DATETIME",
            "text": "valid interval",
            "due_at": "2026-08-25T10:00:00+02:00",
            "ends_at": "2026-08-25T11:00:00+02:00",
        },
    )
    assert response.status_code == 201, response.text
    item = response.json()["items"][0]
    assert item["due_at"].endswith("Z")
    assert item["ends_at"].endswith("Z")
    assert utc_instant(item["due_at"]) == datetime(2026, 8, 25, 8, tzinfo=UTC)
    assert utc_instant(item["ends_at"]) == datetime(2026, 8, 25, 9, tzinfo=UTC)


@pytest.mark.parametrize(
    "fields",
    [
        {"due_at": "2026-08-25T09:30:00Z"},
        {"ends_at": "2026-08-25T12:00:00Z"},
        {"ends_at": None},
        {"due_at": "2026-08-25T12:00:00Z", "ends_at": "2026-08-25T12:00:00Z"},
        {"due_at": "2026-08-25T12:00:00Z", "ends_at": "2026-08-25T11:00:00Z"},
    ],
)
async def test_datetime_update_rejects_unpaired_or_invalid_interval(
    client: AsyncClient, alice_headers: dict[str, str], fields: dict[str, str | None]
) -> None:
    calendar = await create_calendar(client, alice_headers)
    created = await client.post(
        "/api/reminders",
        headers=alice_headers,
        json={
            "calendar_id": calendar["id"],
            "kind": "DATETIME",
            "text": "update interval",
            "due_at": "2026-08-25T09:00:00Z",
            "ends_at": "2026-08-25T10:00:00Z",
        },
    )
    assert created.status_code == 201, created.text
    item = created.json()["items"][0]
    response = await client.patch(
        f"/api/reminders/{item['id']}",
        headers=alice_headers,
        json={"version": item["version"], **fields},
    )
    assert response.status_code == 422, response.text


async def test_datetime_update_accepts_both_times(
    client: AsyncClient, alice_headers: dict[str, str]
) -> None:
    calendar = await create_calendar(client, alice_headers)
    created = await client.post(
        "/api/reminders",
        headers=alice_headers,
        json={
            "calendar_id": calendar["id"],
            "kind": "DATETIME",
            "text": "update both",
            "due_at": "2026-08-25T09:00:00Z",
            "ends_at": "2026-08-25T10:00:00Z",
        },
    )
    assert created.status_code == 201, created.text
    item = created.json()["items"][0]
    response = await client.patch(
        f"/api/reminders/{item['id']}",
        headers=alice_headers,
        json={
            "version": item["version"],
            "due_at": "2026-08-25T12:00:00Z",
            "ends_at": "2026-08-25T13:30:00Z",
        },
    )
    assert response.status_code == 200, response.text
    updated = response.json()
    assert utc_instant(updated["due_at"]) == datetime(2026, 8, 25, 12, tzinfo=UTC)
    assert utc_instant(updated["ends_at"]) == datetime(2026, 8, 25, 13, 30, tzinfo=UTC)


async def test_datetime_future_series_shifts_intervals_without_changing_earlier_items(
    client: AsyncClient, alice_headers: dict[str, str]
) -> None:
    calendar = await create_calendar(client, alice_headers)
    # An interval longer than the series lets the current implementation reach the update.
    created = await client.post(
        "/api/reminders",
        headers=alice_headers,
        json={
            "calendar_id": calendar["id"],
            "kind": "DATETIME",
            "text": "weekly interval",
            "due_at": "2026-08-25T09:00:00Z",
            "ends_at": "2026-09-09T10:00:00Z",
            "repeat": True,
            "recurrence_period": "WEEKLY",
            "recurrence_count": 3,
        },
    )
    assert created.status_code == 201, created.text
    items = created.json()["items"]
    assert len(items) == 3
    assert utc_instant(items[0]["due_at"]) == datetime(2026, 8, 25, 9, tzinfo=UTC)
    assert utc_instant(items[0]["ends_at"]) == datetime(2026, 9, 9, 10, tzinfo=UTC)
    selected = items[1]
    response = await client.patch(
        f"/api/reminders/{selected['id']}?scope=future",
        headers=alice_headers,
        json={
            "version": selected["version"],
            "due_at": "2026-09-01T10:30:00Z",
            "ends_at": "2026-09-16T11:30:00Z",
        },
    )
    assert response.status_code == 200, response.text
    found = await client.get(
        f"/api/search?calendar_id={calendar['id']}&text=weekly+interval", headers=alice_headers
    )
    assert found.status_code == 200, found.text
    by_id = {item["id"]: item for item in found.json()}
    assert set(by_id) == {item["id"] for item in items}
    expected = [
        (datetime(2026, 8, 25, 9, tzinfo=UTC), datetime(2026, 9, 9, 10, tzinfo=UTC)),
        (datetime(2026, 9, 1, 10, 30, tzinfo=UTC), datetime(2026, 9, 16, 11, 30, tzinfo=UTC)),
        (datetime(2026, 9, 8, 10, 30, tzinfo=UTC), datetime(2026, 9, 23, 11, 30, tzinfo=UTC)),
    ]
    for original, (start, end) in zip(items, expected, strict=True):
        actual = by_id[original["id"]]
        actual_start = utc_instant(actual["due_at"])
        actual_end = utc_instant(actual["ends_at"])
        assert actual_start == start
        assert actual_end == end
        assert actual_end - actual_start == timedelta(days=15, hours=1)


async def test_datetime_recurrence_rejects_end_in_dst_gap_atomically(
    client: AsyncClient, alice_headers: dict[str, str]
) -> None:
    calendar = await create_calendar(client, alice_headers)
    response = await client.post(
        "/api/reminders",
        headers=alice_headers,
        json={
            "calendar_id": calendar["id"],
            "kind": "DATETIME",
            "text": "end gap",
            "due_at": "2026-03-28T01:30:00+01:00",
            "ends_at": "2026-03-28T02:30:00+01:00",
            "repeat": True,
            "recurrence_period": "DAILY",
            "recurrence_count": 3,
        },
    )
    assert response.status_code == 422, response.text
    assert "daylight-saving time gap" in response.json()["detail"]
    assert (await client.get("/api/search?text=end%20gap", headers=alice_headers)).json() == []


@pytest.mark.parametrize("field", ["due_at", "ends_at"])
async def test_datetime_rejects_naive_interval_endpoints(
    client: AsyncClient, alice_headers: dict[str, str], field: str
) -> None:
    calendar = await create_calendar(client, alice_headers)
    payload = {
        "calendar_id": calendar["id"],
        "kind": "DATETIME",
        "text": "naive",
        "due_at": "2026-08-25T09:00:00Z",
        "ends_at": "2026-08-25T10:00:00Z",
    }
    payload[field] = payload[field].removesuffix("Z")
    response = await client.post("/api/reminders", headers=alice_headers, json=payload)
    assert response.status_code == 422, response.text


async def test_day_reminder_forbids_end(client: AsyncClient, alice_headers: dict[str, str]) -> None:
    calendar = await create_calendar(client, alice_headers)
    response = await client.post(
        "/api/reminders",
        headers=alice_headers,
        json={
            "calendar_id": calendar["id"],
            "kind": "DAY",
            "text": "day",
            "due_date": "2026-08-25",
            "ends_at": "2026-08-25T10:00:00Z",
        },
    )
    assert response.status_code == 422, response.text


async def test_datetime_recurrence_preserves_interval_day_offset_on_short_month(
    client: AsyncClient, alice_headers: dict[str, str]
) -> None:
    calendar = await create_calendar(client, alice_headers)
    response = await client.post(
        "/api/reminders",
        headers=alice_headers,
        json={
            "calendar_id": calendar["id"],
            "kind": "DATETIME",
            "text": "long monthly",
            "due_at": "2026-01-30T09:00:00+01:00",
            "ends_at": "2026-02-02T10:00:00+01:00",
            "repeat": True,
            "recurrence_period": "MONTHLY",
            "recurrence_count": 2,
        },
    )
    assert response.status_code == 201, response.text
    second = response.json()["items"][1]
    assert utc_instant(second["due_at"]) == datetime(2026, 2, 28, 8, tzinfo=UTC)
    assert utc_instant(second["ends_at"]) == datetime(2026, 3, 3, 9, tzinfo=UTC)


async def test_datetime_preserves_explicit_later_offset_in_first_interval(
    client: AsyncClient, alice_headers: dict[str, str]
) -> None:
    calendar = await create_calendar(client, alice_headers)
    response = await client.post(
        "/api/reminders",
        headers=alice_headers,
        json={
            "calendar_id": calendar["id"],
            "kind": "DATETIME",
            "text": "overlap end",
            "due_at": "2026-10-24T21:00:00Z",
            "ends_at": "2026-10-25T01:30:00Z",
        },
    )
    assert response.status_code == 201, response.text
    assert utc_instant(response.json()["items"][0]["ends_at"]) == datetime(
        2026, 10, 25, 1, 30, tzinfo=UTC
    )


async def test_datetime_recurrence_preserves_first_overlap_instant(
    client: AsyncClient, alice_headers: dict[str, str]
) -> None:
    calendar = await create_calendar(client, alice_headers)
    response = await client.post(
        "/api/reminders",
        headers=alice_headers,
        json={
            "calendar_id": calendar["id"],
            "kind": "DATETIME",
            "text": "overlap recurrence",
            "due_at": "2026-10-25T01:30:00Z",
            "ends_at": "2026-10-25T02:30:00Z",
            "repeat": True,
            "recurrence_period": "DAILY",
            "recurrence_count": 3,
        },
    )
    assert response.status_code == 201, response.text
    items = response.json()["items"]
    assert [utc_instant(item["due_at"]) for item in items] == [
        datetime(2026, 10, 25, 1, 30, tzinfo=UTC),
        datetime(2026, 10, 26, 1, 30, tzinfo=UTC),
        datetime(2026, 10, 27, 1, 30, tzinfo=UTC),
    ]
    assert [utc_instant(item["ends_at"]) for item in items] == [
        datetime(2026, 10, 25, 2, 30, tzinfo=UTC),
        datetime(2026, 10, 26, 2, 30, tzinfo=UTC),
        datetime(2026, 10, 27, 2, 30, tzinfo=UTC),
    ]


async def test_datetime_later_occurrence_uses_existing_overlap_fold(
    client: AsyncClient, alice_headers: dict[str, str]
) -> None:
    calendar = await create_calendar(client, alice_headers)
    response = await client.post(
        "/api/reminders",
        headers=alice_headers,
        json={
            "calendar_id": calendar["id"],
            "kind": "DATETIME",
            "text": "later overlap",
            "due_at": "2026-10-24T00:30:00Z",
            "ends_at": "2026-10-24T02:30:00Z",
            "repeat": True,
            "recurrence_period": "DAILY",
            "recurrence_count": 3,
        },
    )
    assert response.status_code == 201, response.text
    assert [utc_instant(item["due_at"]) for item in response.json()["items"]] == [
        datetime(2026, 10, 24, 0, 30, tzinfo=UTC),
        datetime(2026, 10, 25, 0, 30, tzinfo=UTC),
        datetime(2026, 10, 26, 1, 30, tzinfo=UTC),
    ]


async def test_auth_calendar_preferences_and_sharing(
    client: AsyncClient, alice_headers: dict[str, str], bob_headers: dict[str, str]
) -> None:
    assert (await client.get("/api/health", headers=alice_headers)).status_code == 200
    assert (await client.get("/api/health")).status_code == 401
    assert (await client.get("/api/me")).status_code == 401
    me = await client.get("/api/me", headers=alice_headers)
    assert "password_hash" not in me.json()
    calendar = await create_calendar(client, alice_headers)
    assert calendar["text_color"] == "#000000"
    assert (await client.get("/api/calendars", headers=bob_headers)).json() == []

    share = await client.post(
        f"/api/calendars/{calendar['id']}/shares",
        headers=alice_headers,
        json={"username": "bob"},
    )
    assert share.status_code == 201
    assert len((await client.get("/api/calendars", headers=bob_headers)).json()) == 1

    preferences = await client.patch(
        "/api/preferences",
        headers=bob_headers,
        json={"selected_calendar_ids": [calendar["id"]], "locale": "en"},
    )
    assert preferences.status_code == 200
    assert preferences.json()["locale"] == "en"

    removed = await client.delete(
        f"/api/calendars/{calendar['id']}/shares/{share.json()['user']['id']}",
        headers=alice_headers,
    )
    assert removed.status_code == 200
    assert (await client.get("/api/preferences", headers=bob_headers)).json()[
        "selected_calendar_ids"
    ] == []

    forbidden = await client.patch(
        f"/api/calendars/{calendar['id']}",
        headers=bob_headers,
        json={"version": 1, "name": "No"},
    )
    assert forbidden.status_code == 404


async def test_tags_weekly_reminders_search_and_stale_version(
    client: AsyncClient, alice_headers: dict[str, str]
) -> None:
    calendar = await create_calendar(client, alice_headers)
    tag = await client.post(
        f"/api/calendars/{calendar['id']}/tags",
        headers=alice_headers,
        json={"name": "urgent"},
    )
    assert tag.status_code == 201
    created = await client.post(
        "/api/reminders",
        headers=alice_headers,
        json={
            "calendar_id": calendar["id"],
            "kind": "DAY",
            "text": "prepare report",
            "due_date": "2026-08-24",
            "tag_ids": [tag.json()["id"]],
            "repeat": True,
            "recurrence_period": "WEEKLY",
            "recurrence_count": 2,
        },
    )
    assert created.status_code == 201, created.text
    reminders = created.json()["items"]
    assert [item["due_date"] for item in reminders] == ["2026-08-24", "2026-08-31"]

    duplicate = await client.post(
        "/api/reminders",
        headers=alice_headers,
        json={
            "calendar_id": calendar["id"],
            "kind": "DAY",
            "text": "prepare report",
            "due_date": "2026-08-24",
        },
    )
    assert duplicate.json()["warnings"]

    week = await client.get("/api/weeks/2026-08-24", headers=alice_headers)
    assert week.status_code == 200
    assert len(week.json()["reminders"]) == 2
    found = await client.get("/api/search?tag=urgent&text=report", headers=alice_headers)
    assert len(found.json()) == 2

    item = reminders[0]
    updated = await client.patch(
        f"/api/reminders/{item['id']}",
        headers=alice_headers,
        json={"version": item["version"], "completed": True},
    )
    assert updated.status_code == 200
    stale = await client.patch(
        f"/api/reminders/{item['id']}",
        headers=alice_headers,
        json={"version": item["version"], "completed": False},
    )
    assert stale.status_code == 409

    sunday = await client.post(
        "/api/reminders",
        headers=alice_headers,
        json={
            "calendar_id": calendar["id"],
            "kind": "DAY",
            "text": "Sunday task",
            "due_date": date(2026, 8, 30).isoformat(),
        },
    )
    assert sunday.status_code == 201, sunday.text
    week = await client.get("/api/weeks/2026-08-24", headers=alice_headers)
    assert week.json()["end"] == "2026-08-30"
    assert sunday.json()["items"][0]["id"] in [item["id"] for item in week.json()["reminders"]]


async def test_sunday_timed_one_off_in_week(
    client: AsyncClient, alice_headers: dict[str, str]
) -> None:
    calendar = await create_calendar(client, alice_headers)
    created = await client.post(
        "/api/reminders",
        headers=alice_headers,
        json={
            "calendar_id": calendar["id"],
            "kind": "DATETIME",
            "text": "Sunday timed task",
            "due_at": "2026-08-30T23:00:00+02:00",
            "ends_at": "2026-08-31T00:00:00+02:00",
        },
    )
    assert created.status_code == 201, created.text
    week = await client.get("/api/weeks/2026-08-24", headers=alice_headers)
    assert week.json()["end"] == "2026-08-30"
    assert created.json()["items"][0]["id"] in [item["id"] for item in week.json()["reminders"]]
    following = await client.get("/api/weeks/2026-08-31", headers=alice_headers)
    assert created.json()["items"][0]["id"] not in [
        item["id"] for item in following.json()["reminders"]
    ]


@pytest.mark.parametrize(
    ("fields", "valid"),
    [
        ({"recurrence_count": 3}, True),
        ({"recurrence_end_date": "2026-08-26"}, True),
        ({"recurrence_count": 3, "recurrence_end_date": None}, True),
        ({"recurrence_count": None, "recurrence_end_date": "2026-08-26"}, True),
        ({"recurrence_count": 3, "recurrence_end_date": "2026-08-26"}, False),
        ({"recurrence_end_date": "2026-08-26", "recurrence_period": None}, False),
        ({}, False),
    ],
)
def test_repeated_reminders_require_exactly_one_recurrence_bound(
    fields: dict[str, object], valid: bool
) -> None:
    payload = {
        "calendar_id": "00000000-0000-0000-0000-000000000001",
        "kind": "DAY",
        "text": "task",
        "due_date": "2026-08-24",
        "repeat": True,
        "recurrence_period": "DAILY",
        **fields,
    }
    if valid:
        ReminderCreate(**payload)
    else:
        with pytest.raises(ValidationError):
            ReminderCreate(**payload)


@pytest.mark.parametrize("repeat", [False, True])
@pytest.mark.parametrize("weekly_count", [None, 1, 2])
async def test_weekly_count_requires_default(
    client: AsyncClient, alice_headers: dict[str, str], repeat: bool, weekly_count: int | None
) -> None:
    calendar = await create_calendar(client, alice_headers)
    payload = {
        "calendar_id": calendar["id"],
        "kind": "DAY",
        "text": "task",
        "due_date": "2026-08-24",
        "repeat": repeat,
    }
    if repeat:
        payload.update(recurrence_period="WEEKLY", recurrence_count=2)
    if weekly_count is not None:
        payload["weekly_count"] = weekly_count
    response = await client.post("/api/reminders", headers=alice_headers, json=payload)
    assert response.status_code == (422 if weekly_count == 2 else 201), response.text


@pytest.mark.parametrize(
    ("period", "base", "end", "expected"),
    [
        ("DAILY", "2026-08-29", "2026-08-30", ["2026-08-29", "2026-08-30"]),
        ("WEEKDAYS", "2026-08-28", "2026-09-01", ["2026-08-28", "2026-08-31", "2026-09-01"]),
        ("WEEKLY", "2026-08-24", "2026-09-07", ["2026-08-24", "2026-08-31", "2026-09-07"]),
        ("BIWEEKLY", "2026-08-24", "2026-09-21", ["2026-08-24", "2026-09-07", "2026-09-21"]),
        ("MONTHLY", "2026-08-31", "2026-10-31", ["2026-08-31", "2026-09-30", "2026-10-31"]),
    ],
)
async def test_recurrence_uses_inclusive_end_date(
    client: AsyncClient,
    alice_headers: dict[str, str],
    period: str,
    base: str,
    end: str,
    expected: list[str],
) -> None:
    calendar = await create_calendar(client, alice_headers, f"Repeat {period}")
    response = await client.post(
        "/api/reminders",
        headers=alice_headers,
        json={
            "calendar_id": calendar["id"],
            "kind": "DAY",
            "text": f"{period} task",
            "due_date": base,
            "repeat": True,
            "recurrence_period": period,
            "recurrence_end_date": end,
        },
    )
    assert response.status_code == 201, response.text
    assert [item["due_date"] for item in response.json()["items"]] == expected


async def test_recurrence_rejects_end_before_due_date(
    client: AsyncClient, alice_headers: dict[str, str]
) -> None:
    calendar = await create_calendar(client, alice_headers, "Invalid repeat")
    response = await client.post(
        "/api/reminders",
        headers=alice_headers,
        json={
            "calendar_id": calendar["id"],
            "kind": "DAY",
            "text": "invalid repeat",
            "due_date": "2026-08-24",
            "repeat": True,
            "recurrence_period": "DAILY",
            "recurrence_end_date": "2026-08-23",
        },
    )
    assert response.status_code == 422
    assert response.json()["detail"] == "recurrence end must not precede due date"


async def test_recurrence_accepts_exactly_1000_occurrences(
    client: AsyncClient, alice_headers: dict[str, str]
) -> None:
    calendar = await create_calendar(client, alice_headers, "1000-occurrence repeat")
    response = await client.post(
        "/api/reminders",
        headers=alice_headers,
        json={
            "calendar_id": calendar["id"],
            "kind": "DAY",
            "text": "1000-occurrence repeat",
            "due_date": "2026-08-24",
            "repeat": True,
            "recurrence_period": "DAILY",
            "recurrence_end_date": "2029-05-19",
        },
    )
    assert response.status_code == 201, response.text
    items = response.json()["items"]
    assert len(items) == 1000
    assert items[-1]["due_date"] == "2029-05-19"


async def test_recurrence_rejects_exactly_1001_occurrences(
    client: AsyncClient, alice_headers: dict[str, str]
) -> None:
    calendar = await create_calendar(client, alice_headers, "Over-limit repeat")
    response = await client.post(
        "/api/reminders",
        headers=alice_headers,
        json={
            "calendar_id": calendar["id"],
            "kind": "DAY",
            "text": "over-limit repeat",
            "due_date": "2026-08-24",
            "repeat": True,
            "recurrence_period": "DAILY",
            "recurrence_end_date": "2029-05-20",
        },
    )
    assert response.status_code == 422
    assert response.json()["detail"] == "recurrence exceeds 1000 occurrences"
    found = await client.get("/api/search?text=over-limit%20repeat", headers=alice_headers)
    assert found.json() == []


async def test_recurrence_timed_end_date_preserves_wall_clock_across_dst(
    client: AsyncClient, alice_headers: dict[str, str]
) -> None:
    calendar = await create_calendar(client, alice_headers, "Timed repeat")
    response = await client.post(
        "/api/reminders",
        headers=alice_headers,
        json={
            "calendar_id": calendar["id"],
            "kind": "DATETIME",
            "text": "timed recurrence",
            "due_at": "2026-03-21T09:00:00+01:00",
            "ends_at": "2026-03-21T10:00:00+01:00",
            "repeat": True,
            "recurrence_period": "WEEKLY",
            "recurrence_end_date": "2026-04-04",
        },
    )
    assert response.status_code == 201, response.text
    local_due_times = [
        datetime.fromisoformat(item["due_at"]).astimezone(ZoneInfo("Europe/Madrid")).isoformat()
        for item in response.json()["items"]
    ]
    assert local_due_times == [
        "2026-03-21T09:00:00+01:00",
        "2026-03-28T09:00:00+01:00",
        "2026-04-04T09:00:00+02:00",
    ]


async def test_recurring_series_periods_and_future_changes(
    client: AsyncClient, alice_headers: dict[str, str]
) -> None:
    calendar = await create_calendar(client, alice_headers)
    cases = [
        ("DAILY", "2026-08-29", ["2026-08-29", "2026-08-30", "2026-08-31"]),
        ("WEEKDAYS", "2026-08-28", ["2026-08-28", "2026-08-31", "2026-09-01"]),
        ("BIWEEKLY", "2026-08-24", ["2026-08-24", "2026-09-07", "2026-09-21"]),
        ("MONTHLY", "2026-01-31", ["2026-01-31", "2026-02-28", "2026-03-31"]),
    ]

    series_ids: list[str] = []
    for period, due_date, expected_dates in cases:
        created = await client.post(
            "/api/reminders",
            headers=alice_headers,
            json={
                "calendar_id": calendar["id"],
                "kind": "DAY",
                "text": period,
                "due_date": due_date,
                "repeat": True,
                "recurrence_period": period,
                "recurrence_count": 3,
            },
        )
        assert created.status_code == 201, created.text
        items = created.json()["items"]
        assert [item["due_date"] for item in items] == expected_dates
        assert len({item["series_id"] for item in items}) == 1
        assert [item["recurrence_index"] for item in items] == [0, 1, 2]
        assert all(item["recurrence_count"] == 3 for item in items)
        assert all(item["recurrence_end_date"] == expected_dates[-1] for item in items)
        series_ids.append(items[0]["series_id"])

    invalid = await client.post(
        "/api/reminders",
        headers=alice_headers,
        json={
            "calendar_id": calendar["id"],
            "kind": "DAY",
            "text": "invalid count",
            "due_date": "2026-08-24",
            "repeat": True,
            "recurrence_period": "DAILY",
            "recurrence_count": 1,
        },
    )
    assert invalid.status_code == 422

    editable = await client.get(
        f"/api/search?calendar_id={calendar['id']}&text=BIWEEKLY",
        headers=alice_headers,
    )
    items = editable.json()
    second = items[1]
    changed = await client.patch(
        f"/api/reminders/{second['id']}?scope=future",
        headers=alice_headers,
        json={
            "version": second["version"],
            "text": "updated series",
            "due_date": "2026-09-08",
        },
    )
    assert changed.status_code == 200, changed.text

    updated = await client.get(
        f"/api/search?calendar_id={calendar['id']}&text=BIWEEKLY",
        headers=alice_headers,
    )
    assert len(updated.json()) == 1
    assert updated.json()[0]["due_date"] == "2026-08-24"
    updated_future = await client.get(
        f"/api/search?calendar_id={calendar['id']}&text=updated+series",
        headers=alice_headers,
    )
    assert [item["due_date"] for item in updated_future.json()] == [
        "2026-09-08",
        "2026-09-22",
    ]

    removed = await client.delete(
        f"/api/reminders/{second['id']}?version={changed.json()['version']}&scope=future",
        headers=alice_headers,
    )
    assert removed.status_code == 200, removed.text
    remaining = await client.get(
        f"/api/search?calendar_id={calendar['id']}&text=updated+series",
        headers=alice_headers,
    )
    assert remaining.json() == []

    assert len({series_id for series_id in series_ids if series_id}) == len(cases)


async def test_day_board_accepts_seven_columns_and_validates_reminders(
    client: AsyncClient, alice_headers: dict[str, str]
) -> None:
    calendar = await create_calendar(client, alice_headers)
    created = await client.post(
        "/api/reminders",
        headers=alice_headers,
        json={
            "calendar_id": calendar["id"],
            "kind": "DAY",
            "text": "seven-day board",
            "due_date": "2026-08-24",
        },
    )
    assert created.status_code == 201, created.text
    reminder = created.json()["items"][0]
    columns = [
        {"date": (date(2026, 8, 24) + timedelta(days=day)).isoformat(), "reminder_ids": []}
        for day in range(7)
    ]
    columns[6]["reminder_ids"] = [reminder["id"]]
    payload = {"columns": columns, "versions": {reminder["id"]: reminder["version"]}}
    board = await client.put("/api/reminders/day-board", headers=alice_headers, json=payload)
    assert board.status_code == 200, board.text
    assert board.json()[0]["due_date"] == "2026-08-30"
    assert board.json()[0]["version"] == reminder["version"] + 1

    stale = await client.put("/api/reminders/day-board", headers=alice_headers, json=payload)
    assert stale.status_code == 409, stale.text
    missing_version = await client.put(
        "/api/reminders/day-board", headers=alice_headers, json={**payload, "versions": {}}
    )
    assert missing_version.status_code == 422, missing_version.text
    duplicate_columns = [dict(column) for column in columns]
    duplicate_columns[0]["reminder_ids"] = [reminder["id"]]
    duplicate = await client.put(
        "/api/reminders/day-board",
        headers=alice_headers,
        json={**payload, "columns": duplicate_columns},
    )
    assert duplicate.status_code == 422, duplicate.text
    unknown_id = str(uuid.uuid4())
    unknown_columns = [dict(column) for column in columns]
    unknown_columns[6]["reminder_ids"] = [unknown_id]
    unknown = await client.put(
        "/api/reminders/day-board",
        headers=alice_headers,
        json={"columns": unknown_columns, "versions": {unknown_id: 1}},
    )
    assert unknown.status_code == 422, unknown.text
    for invalid_columns in ([], [*columns, columns[0]]):
        response = await client.put(
            "/api/reminders/day-board",
            headers=alice_headers,
            json={"columns": invalid_columns, "versions": {}},
        )
        assert response.status_code == 422, response.text
        assert response.json()["detail"][0]["loc"] == ["body", "columns"]


async def test_day_board_floating_tasks_and_soft_delete(
    client: AsyncClient, alice_headers: dict[str, str], bob_headers: dict[str, str]
) -> None:
    calendar = await create_calendar(client, alice_headers)
    await client.post(
        f"/api/calendars/{calendar['id']}/shares",
        headers=alice_headers,
        json={"username": "bob"},
    )
    created = await client.post(
        "/api/reminders",
        headers=bob_headers,
        json={
            "calendar_id": calendar["id"],
            "kind": "DAY",
            "text": "shared edit",
            "due_date": "2026-08-24",
        },
    )
    reminder = created.json()["items"][0]
    board = await client.put(
        "/api/reminders/day-board",
        headers=bob_headers,
        json={
            "columns": [{"date": "2026-08-25", "reminder_ids": [reminder["id"]]}],
            "versions": {reminder["id"]: reminder["version"]},
        },
    )
    assert board.status_code == 200
    assert board.json()[0]["due_date"] == "2026-08-25"

    category = await client.post("/api/categories", headers=bob_headers, json={"name": "Ideas"})
    task = await client.post(
        "/api/floating-tasks",
        headers=bob_headers,
        json={
            "calendar_id": calendar["id"],
            "category_id": category.json()["id"],
            "text": "floating",
        },
    )
    assert task.status_code == 201
    visible_categories = await client.get("/api/categories", headers=alice_headers)
    assert category.json()["id"] in {item["id"] for item in visible_categories.json()}
    assert (
        await client.patch(
            f"/api/categories/{category.json()['id']}",
            headers=alice_headers,
            json={"version": 1, "name": "Owner only"},
        )
    ).status_code == 404
    changed = await client.patch(
        f"/api/floating-tasks/{task.json()['id']}",
        headers=bob_headers,
        json={"version": 1, "completed": True},
    )
    assert changed.status_code == 200
    assert (
        await client.delete(
            f"/api/floating-tasks/{task.json()['id']}?version={changed.json()['version']}",
            headers=bob_headers,
        )
    ).status_code == 200
    assert (
        await client.patch(
            "/api/preferences",
            headers=alice_headers,
            json={"selected_calendar_ids": [calendar["id"]]},
        )
    ).status_code == 200
    assert (
        await client.delete(
            f"/api/calendars/{calendar['id']}?version={calendar['version']}",
            headers=alice_headers,
        )
    ).status_code == 200
    assert (await client.get("/api/preferences", headers=alice_headers)).json()[
        "selected_calendar_ids"
    ] == []


async def test_complete_calendar_tag_and_category_management(
    client: AsyncClient, alice_headers: dict[str, str], bob_headers: dict[str, str]
) -> None:
    first = await create_calendar(client, alice_headers, "First")
    second = await create_calendar(client, alice_headers, "Second")
    updated = await client.patch(
        f"/api/calendars/{first['id']}",
        headers=alice_headers,
        json={"version": 1, "name": "Renamed", "color": "#000000"},
    )
    assert updated.status_code == 200
    assert updated.json()["text_color"] == "#FFFFFF"
    duplicate_name = await client.patch(
        f"/api/calendars/{second['id']}",
        headers=alice_headers,
        json={"version": 1, "name": "Renamed"},
    )
    assert duplicate_name.status_code == 409

    await client.post(
        f"/api/calendars/{first['id']}/shares",
        headers=alice_headers,
        json={"username": "bob"},
    )
    shares = await client.get(f"/api/calendars/{first['id']}/shares", headers=alice_headers)
    assert shares.json()[0]["user"]["username"] == "bob"
    member_id = shares.json()[0]["user"]["id"]
    removed = await client.delete(
        f"/api/calendars/{first['id']}/shares/{member_id}", headers=alice_headers
    )
    assert removed.status_code == 200

    tag = await client.post(
        f"/api/calendars/{first['id']}/tags",
        headers=alice_headers,
        json={"name": "one"},
    )
    assert (
        len((await client.get(f"/api/calendars/{first['id']}/tags", headers=alice_headers)).json())
        == 1
    )
    assert (
        await client.delete(f"/api/tags/{tag.json()['id']}", headers=alice_headers)
    ).status_code == 200

    category_a = await client.post("/api/categories", headers=alice_headers, json={"name": "A"})
    category_b = await client.post("/api/categories", headers=alice_headers, json={"name": "B"})
    categories = (await client.get("/api/categories", headers=alice_headers)).json()
    assert len(categories) == 3
    duplicate_category = await client.patch(
        f"/api/categories/{category_b.json()['id']}",
        headers=alice_headers,
        json={"version": category_b.json()["version"], "name": "A"},
    )
    assert duplicate_category.status_code == 409
    renamed = await client.patch(
        f"/api/categories/{category_a.json()['id']}",
        headers=alice_headers,
        json={"version": 1, "name": "A+"},
    )
    assert renamed.status_code == 200
    reordered = await client.put(
        "/api/categories/order",
        headers=alice_headers,
        json={
            "ids": [category_b.json()["id"], category_a.json()["id"]],
            "versions": {
                category_b.json()["id"]: category_b.json()["version"],
                category_a.json()["id"]: renamed.json()["version"],
            },
        },
    )
    assert [item["position"] for item in reordered.json()] == [0, 1]
    assert (
        await client.delete(
            f"/api/categories/{category_b.json()['id']}?version={reordered.json()[0]['version']}",
            headers=alice_headers,
        )
    ).status_code == 200


async def test_datetime_move_delete_and_floating_reorder(
    client: AsyncClient, alice_headers: dict[str, str]
) -> None:
    source = await create_calendar(client, alice_headers, "Source")
    target = await create_calendar(client, alice_headers, "Target")
    tag = await client.post(
        f"/api/calendars/{source['id']}/tags",
        headers=alice_headers,
        json={"name": "copied"},
    )
    created = await client.post(
        "/api/reminders",
        headers=alice_headers,
        json={
            "calendar_id": source["id"],
            "kind": "DATETIME",
            "text": "appointment",
            "due_at": "2026-08-29T12:30:00+02:00",
            "ends_at": "2026-08-29T13:30:00+02:00",
            "tag_ids": [tag.json()["id"]],
        },
    )
    item = created.json()["items"][0]
    moved = await client.patch(
        f"/api/reminders/{item['id']}",
        headers=alice_headers,
        json={
            "version": item["version"],
            "calendar_id": target["id"],
            "due_at": "2026-09-05T13:30:00+02:00",
            "ends_at": "2026-09-05T14:30:00+02:00",
            "text": "moved appointment",
        },
    )
    assert moved.status_code == 200, moved.text
    assert moved.json()["calendar_id"] == target["id"]
    target_tags = await client.get(f"/api/calendars/{target['id']}/tags", headers=alice_headers)
    assert target_tags.json()[0]["name"] == "copied"
    assert (
        await client.delete(
            f"/api/reminders/{item['id']}?version={moved.json()['version']}",
            headers=alice_headers,
        )
    ).status_code == 200
    assert (
        await client.get("/api/search?calendar_id=" + target["id"], headers=alice_headers)
    ).json() == []
    assert (await client.get("/api/weeks/2026-08-25", headers=alice_headers)).status_code == 422

    category = await client.post("/api/categories", headers=alice_headers, json={"name": "Queue"})
    tasks = []
    for text in ("one", "two"):
        response = await client.post(
            "/api/floating-tasks",
            headers=alice_headers,
            json={
                "calendar_id": target["id"],
                "category_id": category.json()["id"],
                "text": text,
            },
        )
        tasks.append(response.json())
    listed = await client.get(
        f"/api/floating-tasks?calendar_id={target['id']}", headers=alice_headers
    )
    assert len(listed.json()) == 2
    ordered = await client.put(
        "/api/floating-tasks/order",
        headers=alice_headers,
        json={
            "ids": [tasks[1]["id"], tasks[0]["id"]],
            "versions": {
                tasks[1]["id"]: tasks[1]["version"],
                tasks[0]["id"]: tasks[0]["version"],
            },
        },
    )
    assert [item["position"] for item in ordered.json()] == [0, 1]
    in_use = await client.delete(
        f"/api/categories/{category.json()['id']}?version={category.json()['version']}",
        headers=alice_headers,
    )
    assert in_use.status_code == 409


async def test_validation_and_conflict_responses(
    client: AsyncClient, alice_headers: dict[str, str]
) -> None:
    assert (await client.get("/api/preferences", headers=alice_headers)).status_code == 200
    calendar = await create_calendar(client, alice_headers, "Unique")
    assert (
        await client.post(
            "/api/calendars",
            headers=alice_headers,
            json={"name": "Unique", "color": "#123456"},
        )
    ).status_code == 409
    assert (
        await client.patch(
            f"/api/calendars/{calendar['id']}",
            headers=alice_headers,
            json={"version": 999, "name": "stale"},
        )
    ).status_code == 409
    assert (
        await client.post(
            f"/api/calendars/{calendar['id']}/shares",
            headers=alice_headers,
            json={"username": "alice"},
        )
    ).status_code == 409
    assert (
        await client.delete(
            f"/api/calendars/{calendar['id']}/shares/00000000-0000-0000-0000-000000000001",
            headers=alice_headers,
        )
    ).status_code == 404

    tag = await client.post(
        f"/api/calendars/{calendar['id']}/tags",
        headers=alice_headers,
        json={"name": "duplicate"},
    )
    assert tag.status_code == 201
    assert (
        await client.post(
            f"/api/calendars/{calendar['id']}/tags",
            headers=alice_headers,
            json={"name": "duplicate"},
        )
    ).status_code == 409
    invalid_tags = await client.post(
        "/api/reminders",
        headers=alice_headers,
        json={
            "calendar_id": calendar["id"],
            "kind": "DAY",
            "text": "bad tags",
            "due_date": "2026-08-24",
            "tag_ids": [
                "00000000-0000-0000-0000-000000000001",
            ],
        },
    )
    assert invalid_tags.status_code == 422

    category = await client.post(
        "/api/categories", headers=alice_headers, json={"name": "Conflict"}
    )
    assert (
        await client.patch(
            f"/api/categories/{category.json()['id']}",
            headers=alice_headers,
            json={"version": 999, "name": "stale"},
        )
    ).status_code == 409
    assert (
        await client.put(
            "/api/categories/order",
            headers=alice_headers,
            json={"ids": ["00000000-0000-0000-0000-000000000001"]},
        )
    ).status_code == 422


async def test_recurrence_metadata_and_single_occurrence(
    client: AsyncClient, alice_headers: dict[str, str]
) -> None:
    calendar = await create_calendar(client, alice_headers, "Single occurrence")
    payload = {
        "calendar_id": calendar["id"],
        "kind": "DAY",
        "text": "single repeat",
        "due_date": "2026-08-24",
        "repeat": True,
        "recurrence_period": "WEEKLY",
        "recurrence_end_date": "2026-08-25",
    }
    response = await client.post("/api/reminders", headers=alice_headers, json=payload)
    assert response.status_code == 201, response.text
    item = response.json()["items"][0]
    assert item["recurrence_end_date"] == "2026-08-25"
    assert item["recurrence_count"] == 1
    assert item["series_id"] is not None
    found = await client.get("/api/search?text=single%20repeat", headers=alice_headers)
    assert found.json()[0]["recurrence_end_date"] == "2026-08-25"


async def test_recurrence_dst_gap_is_atomic(
    client: AsyncClient, alice_headers: dict[str, str]
) -> None:
    calendar = await create_calendar(client, alice_headers, "DST gap")
    response = await client.post(
        "/api/reminders",
        headers=alice_headers,
        json={
            "calendar_id": calendar["id"],
            "kind": "DATETIME",
            "text": "gap repeat",
            "due_at": "2026-03-27T02:30:00+01:00",
            "ends_at": "2026-03-27T03:30:00+01:00",
            "repeat": True,
            "recurrence_period": "DAILY",
            "recurrence_end_date": "2026-03-30",
        },
    )
    assert response.status_code == 422
    assert "daylight-saving time gap" in response.json()["detail"]
    found = await client.get("/api/search?text=gap%20repeat", headers=alice_headers)
    assert found.json() == []


async def test_sunday_recurrence_occurrences_remain_editable(
    client: AsyncClient, alice_headers: dict[str, str]
) -> None:
    calendar = await create_calendar(client, alice_headers, "Sunday editing")
    created = await client.post(
        "/api/reminders",
        headers=alice_headers,
        json={
            "calendar_id": calendar["id"],
            "kind": "DATETIME",
            "text": "Sunday repeat",
            "due_at": "2026-08-29T09:00:00+02:00",
            "ends_at": "2026-08-29T10:00:00+02:00",
            "repeat": True,
            "recurrence_period": "DAILY",
            "recurrence_end_date": "2026-08-31",
        },
    )
    assert created.status_code == 201, created.text
    first, sunday, _ = created.json()["items"]
    updated = await client.patch(
        f"/api/reminders/{sunday['id']}",
        headers=alice_headers,
        json={
            "version": sunday["version"],
            "due_at": "2026-08-30T10:00:00+02:00",
            "ends_at": "2026-08-30T11:00:00+02:00",
        },
    )
    assert updated.status_code == 200, updated.text
    shifted = await client.patch(
        f"/api/reminders/{first['id']}?scope=future",
        headers=alice_headers,
        json={
            "version": first["version"],
            "due_at": "2026-08-29T11:00:00+02:00",
            "ends_at": "2026-08-29T12:00:00+02:00",
        },
    )
    assert shifted.status_code == 200, shifted.text


@pytest.mark.parametrize("start", ["2026-08-29", "2026-08-30"])
@pytest.mark.parametrize("kind", ["DAY", "DATETIME"])
@pytest.mark.parametrize("bound", ["end", "count"])
async def test_weekdays_weekend_start_moves_first_occurrence_to_monday(
    client: AsyncClient, alice_headers: dict[str, str], start: str, kind: str, bound: str
) -> None:
    calendar = await create_calendar(client, alice_headers, "Weekend start")
    payload = {
        "calendar_id": calendar["id"],
        "kind": kind,
        "text": "weekday task",
        "repeat": True,
        "recurrence_period": "WEEKDAYS",
        **(
            {"due_date": start}
            if kind == "DAY"
            else {"due_at": f"{start}T09:00:00+02:00", "ends_at": f"{start}T10:00:00+02:00"}
        ),
        **({"recurrence_end_date": "2026-09-01"} if bound == "end" else {"recurrence_count": 2}),
    }
    response = await client.post("/api/reminders", headers=alice_headers, json=payload)
    assert response.status_code == 201, response.text
    items = response.json()["items"]
    dates = [
        item["due_date"]
        if kind == "DAY"
        else datetime.fromisoformat(item["due_at"])
        .astimezone(ZoneInfo("Europe/Madrid"))
        .date()
        .isoformat()
        for item in items
    ]
    assert dates == ["2026-08-31", "2026-09-01"]


@pytest.mark.parametrize("kind", ["DAY", "DATETIME"])
@pytest.mark.parametrize(
    ("end", "expected_status"),
    [("2026-08-29", 422), ("2026-08-30", 422), ("2026-08-31", 201)],
)
async def test_recurrence_end_must_include_first_weekday(
    client: AsyncClient, alice_headers: dict[str, str], kind: str, end: str, expected_status: int
) -> None:
    calendar = await create_calendar(client, alice_headers, "Weekend boundary")
    response = await client.post(
        "/api/reminders",
        headers=alice_headers,
        json={
            "calendar_id": calendar["id"],
            "kind": kind,
            "text": "boundary repeat",
            **(
                {"due_date": "2026-08-29"}
                if kind == "DAY"
                else {"due_at": "2026-08-29T09:00:00+02:00", "ends_at": "2026-08-29T10:00:00+02:00"}
            ),
            "repeat": True,
            "recurrence_period": "WEEKDAYS",
            "recurrence_end_date": end,
        },
    )
    assert response.status_code == expected_status, response.text
    if expected_status == 422:
        assert response.json()["detail"] == "recurrence end must not precede first occurrence"
        found = await client.get("/api/search?text=boundary%20repeat", headers=alice_headers)
        assert found.json() == []
    else:
        items = response.json()["items"]
        assert len(items) == 1
        assert items[0]["recurrence_count"] == 1
        if kind == "DAY":
            assert items[0]["due_date"] == end
        else:
            local_date = (
                datetime.fromisoformat(items[0]["due_at"])
                .astimezone(ZoneInfo("Europe/Madrid"))
                .date()
            )
            assert local_date.isoformat() == end


def notebook_tab(position: int) -> dict[str, object]:
    return {
        "id": str(uuid.UUID(int=position + 101)),
        "title": f"Tab {position + 1}",
        "content": f"<p>Content {position + 1}</p>",
        "position": position,
    }


async def create_notebook(
    client: AsyncClient, headers: dict[str, str]
) -> dict[str, Any]:
    response = await client.post("/api/notebooks", headers=headers, json={"title": "Notes"})
    assert response.status_code == 201, response.text
    return cast(dict[str, Any], response.json())


async def test_notebook_creation_returns_one_default_tab(
    client: AsyncClient, alice_headers: dict[str, str]
) -> None:
    notebook = await create_notebook(client, alice_headers)

    tabs = notebook.get("tabs", [])
    assert len(tabs) == 1
    tab = tabs[0]
    uuid.UUID(tab["id"])
    assert tab == {
        "id": tab["id"],
        "title": "Страница 1",
        "content": "",
        "position": 0,
    }


async def test_notebook_tabs_are_persisted_and_stale_updates_conflict(
    client: AsyncClient, alice_headers: dict[str, str]
) -> None:
    notebook = await create_notebook(client, alice_headers)
    tabs = [notebook_tab(0), notebook_tab(1)]

    updated = await client.patch(
        f"/api/notebooks/{notebook['id']}",
        headers=alice_headers,
        json={"version": notebook["version"], "tabs": tabs},
    )

    assert updated.status_code == 200, updated.text

    stale = await client.patch(
        f"/api/notebooks/{notebook['id']}",
        headers=alice_headers,
        json={"version": notebook["version"], "tabs": [notebook_tab(0)]},
    )
    assert stale.status_code == 409, stale.text

    refetched = await client.get("/api/notebooks", headers=alice_headers)
    assert refetched.status_code == 200, refetched.text
    persisted = next(item for item in refetched.json() if item["id"] == notebook["id"])
    assert persisted["version"] == updated.json()["version"]
    assert persisted.get("tabs") == tabs
    assert persisted["content"] == tabs[0]["content"]


@pytest.mark.parametrize(
    "tabs",
    [
        pytest.param([], id="empty"),
        pytest.param([notebook_tab(position) for position in range(21)], id="too-many"),
        pytest.param(
            [notebook_tab(0), {**notebook_tab(1), "id": notebook_tab(0)["id"]}],
            id="duplicate-ids",
        ),
        pytest.param([notebook_tab(0), {**notebook_tab(1), "position": 2}], id="position-gap"),
    ],
)
async def test_notebook_tabs_reject_invalid_updates(
    client: AsyncClient, alice_headers: dict[str, str], tabs: list[dict[str, object]]
) -> None:
    notebook = await create_notebook(client, alice_headers)

    response = await client.patch(
        f"/api/notebooks/{notebook['id']}",
        headers=alice_headers,
        json={"version": notebook["version"], "tabs": tabs},
    )

    assert response.status_code == 422, response.text


async def test_notebook_updates_normalize_tabs_and_keep_legacy_content_in_sync(
    client: AsyncClient, alice_headers: dict[str, str]
) -> None:
    notebook = await create_notebook(client, alice_headers)
    tabs = [notebook_tab(1), notebook_tab(0)]

    updated = await client.patch(
        f"/api/notebooks/{notebook['id']}",
        headers=alice_headers,
        json={"version": notebook["version"], "tabs": tabs},
    )

    assert updated.status_code == 200, updated.text
    stored_tabs = updated.json()["tabs"]
    assert [tab["position"] for tab in stored_tabs] == [0, 1]
    assert stored_tabs[0]["id"] == tabs[1]["id"]
    assert updated.json()["content"] == tabs[1]["content"]

    legacy_update = await client.patch(
        f"/api/notebooks/{notebook['id']}",
        headers=alice_headers,
        json={"version": updated.json()["version"], "content": "<p>Legacy</p>"},
    )

    assert legacy_update.status_code == 200, legacy_update.text
    assert legacy_update.json()["content"] == "<p>Legacy</p>"
    assert legacy_update.json()["tabs"][0]["content"] == "<p>Legacy</p>"
    assert legacy_update.json()["tabs"][1] == stored_tabs[1]
