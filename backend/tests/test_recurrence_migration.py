from __future__ import annotations

import importlib.util
from datetime import UTC, date, datetime
from pathlib import Path

import pytest
import sqlalchemy as sa
from alembic.migration import MigrationContext
from alembic.operations import Operations

from app.db import Base


@pytest.mark.parametrize(
    ("timezone", "timed_end"),
    [("Europe/Madrid", "2026-08-25"), ("America/New_York", "2026-08-24")],
)
@pytest.mark.parametrize(
    "constraint_name",
    [
        "ck_reminders_ck_reminders_reminder_recurrence_shape",
        "ck_reminders_reminder_recurrence_shape",
    ],
)
def test_recurrence_migration_backfills_local_dates_and_changes_constraint(
    constraint_name: str,
    timezone: str,
    timed_end: str,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("APP_TIMEZONE", timezone)
    path = Path(__file__).parents[1] / "alembic/versions/20261213_0009_recurrence_end_date.py"
    spec = importlib.util.spec_from_file_location("recurrence_migration", path)
    assert spec and spec.loader
    migration = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(migration)
    engine = sa.create_engine("sqlite://")
    metadata = sa.MetaData()
    reminders = sa.Table(
        "reminders",
        metadata,
        sa.Column("id", sa.Integer, primary_key=True),
        sa.Column("series_id", sa.String),
        sa.Column("recurrence_period", sa.String),
        sa.Column("recurrence_index", sa.Integer),
        sa.Column("recurrence_count", sa.Integer),
        sa.Column("due_date", sa.Date),
        sa.Column("due_at", sa.DateTime(timezone=True)),
        sa.Column("deleted_at", sa.DateTime(timezone=True)),
        sa.CheckConstraint(
            "(series_id IS NULL AND recurrence_period IS NULL AND recurrence_index IS NULL "
            "AND recurrence_count IS NULL) OR "
            "(series_id IS NOT NULL AND recurrence_period IS NOT NULL "
            "AND recurrence_index IS NOT NULL AND recurrence_count IS NOT NULL "
            "AND recurrence_count BETWEEN 2 AND 100 "
            "AND recurrence_index >= 0 AND recurrence_index < recurrence_count)",
            name=constraint_name,
        ),
    )
    metadata.create_all(engine)
    with engine.begin() as conn:
        conn.execute(
            reminders.insert(),
            [
                {
                    "id": 1,
                    "series_id": "timed",
                    "recurrence_period": "DAILY",
                    "recurrence_index": 0,
                    "recurrence_count": 2,
                    "due_date": None,
                    "due_at": datetime(2026, 8, 24, 22, 30, tzinfo=UTC),
                },
                {
                    "id": 2,
                    "series_id": "timed",
                    "recurrence_period": "DAILY",
                    "recurrence_index": 1,
                    "recurrence_count": 2,
                    "due_date": None,
                    "due_at": datetime(2026, 8, 25, 22, 30, tzinfo=UTC),
                },
                {
                    "id": 4,
                    "series_id": "day",
                    "recurrence_period": "DAILY",
                    "recurrence_index": 0,
                    "recurrence_count": 2,
                    "due_date": date(2026, 9, 1),
                    "due_at": None,
                },
                {
                    "id": 5,
                    "series_id": "day",
                    "recurrence_period": "DAILY",
                    "recurrence_index": 1,
                    "recurrence_count": 2,
                    "due_date": date(2026, 9, 2),
                    "due_at": None,
                },
                {
                    "id": 3,
                    "series_id": None,
                    "recurrence_period": None,
                    "recurrence_index": None,
                    "recurrence_count": None,
                    "due_date": date(2026, 8, 20),
                    "due_at": None,
                },
            ],
        )
        conn.execute(
            sa.text("UPDATE reminders SET deleted_at = '2026-10-01' WHERE id IN (2, 4, 5)")
        )
        with Operations.context(
            MigrationContext.configure(conn, opts={"target_metadata": Base.metadata})
        ):
            migration.upgrade()
        rows = conn.execute(
            sa.text("SELECT id, recurrence_end_date FROM reminders ORDER BY id")
        ).all()
        assert [tuple(row) for row in rows] == [
            (1, timed_end),
            (2, timed_end),
            (3, None),
            (4, "2026-09-02"),
            (5, "2026-09-02"),
        ]
        conn.execute(
            sa.text("UPDATE reminders SET recurrence_count = 1000 WHERE series_id = 'timed'")
        )
        conn.execute(sa.text("UPDATE reminders SET recurrence_count = 101 WHERE series_id = 'day'"))
        conn.execute(
            sa.text(
                "INSERT INTO reminders (id, series_id, recurrence_period, recurrence_index, "
                "recurrence_count, due_date) VALUES (6, 'single', 'WEEKLY', 0, 1, '2026-09-07')"
            )
        )
        with Operations.context(
            MigrationContext.configure(conn, opts={"target_metadata": Base.metadata})
        ):
            migration.downgrade()
        assert "recurrence_end_date" not in {
            col["name"] for col in sa.inspect(conn).get_columns("reminders")
        }
        preserved = conn.execute(
            sa.text("SELECT id, recurrence_count FROM reminders ORDER BY id")
        ).all()
        assert [tuple(row) for row in preserved] == [
            (1, 1000),
            (2, 1000),
            (3, None),
            (4, 101),
            (5, 101),
            (6, 1),
        ]
        for invalid_count in (0, 1001):
            with pytest.raises(sa.exc.IntegrityError), conn.begin_nested():
                conn.execute(
                    sa.text("UPDATE reminders SET recurrence_count = :count WHERE id = 6"),
                    {"count": invalid_count},
                )
    engine.dispose()
