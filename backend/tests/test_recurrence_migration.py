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
        with conn.begin_nested() as savepoint:
            for count in (1, 1000):
                conn.execute(
                    sa.text("UPDATE reminders SET recurrence_count = :count WHERE id = 1"),
                    {"count": count},
                )
            savepoint.rollback()
        conn.execute(
            sa.text("UPDATE reminders SET recurrence_count = 100 WHERE series_id = 'timed'")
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
        assert [tuple(row) for row in preserved] == [(1, 100), (2, 100), (3, None), (4, 2), (5, 2)]
        for invalid_count in (1, 101):
            with pytest.raises(sa.exc.IntegrityError), conn.begin_nested():
                conn.execute(
                    sa.text("UPDATE reminders SET recurrence_count = :count WHERE id = 4"),
                    {"count": invalid_count},
                )
    engine.dispose()


@pytest.mark.parametrize("count", [1, 101, 1000])
def test_recurrence_downgrade_rejects_incompatible_counts_without_schema_change(count: int) -> None:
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
        sa.Column("recurrence_end_date", sa.Date),
        sa.CheckConstraint(migration.recurrence_shape(1, 1000), name=migration.CONSTRAINT),
    )
    metadata.create_all(engine)
    with engine.begin() as conn:
        conn.execute(
            reminders.insert(),
            {
                "id": 1,
                "series_id": "series",
                "recurrence_period": "DAILY",
                "recurrence_index": 0,
                "recurrence_count": count,
                "recurrence_end_date": date(2026, 8, 24),
            },
        )
        before_columns = [col["name"] for col in sa.inspect(conn).get_columns("reminders")]
        before_constraints = sa.inspect(conn).get_check_constraints("reminders")
        with (
            pytest.raises(RuntimeError, match="2.*100"),
            Operations.context(
                MigrationContext.configure(conn, opts={"target_metadata": Base.metadata})
            ),
        ):
            migration.downgrade()
        assert [col["name"] for col in sa.inspect(conn).get_columns("reminders")] == before_columns
        assert sa.inspect(conn).get_check_constraints("reminders") == before_constraints
        assert conn.execute(sa.select(reminders.c.recurrence_count)).scalar_one() == count
    engine.dispose()
