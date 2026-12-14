from __future__ import annotations

import importlib.util
from datetime import datetime
from pathlib import Path

import pytest
import sqlalchemy as sa
from alembic.migration import MigrationContext
from alembic.operations import Operations

from app.db import Base


def test_ends_at_migration_backfills_and_requires_timed_ends() -> None:
    path = Path(__file__).parents[1] / "alembic/versions/20261213_0010_reminder_ends_at.py"
    spec = importlib.util.spec_from_file_location("ends_at_migration", path)
    assert spec and spec.loader
    migration = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(migration)
    engine = sa.create_engine("sqlite://")
    metadata = sa.MetaData()
    reminders = sa.Table(
        "reminders",
        metadata,
        sa.Column("id", sa.Integer, primary_key=True),
        sa.Column("kind", sa.String, nullable=False),
        sa.Column("due_at", sa.DateTime(timezone=True)),
        sa.Column("deleted_at", sa.DateTime(timezone=True)),
    )
    metadata.create_all(engine)
    with engine.begin() as conn:
        start = datetime(2026, 8, 24, 23, 30, 45, 123456)
        conn.execute(
            reminders.insert(),
            [
                {"id": 1, "kind": "DATETIME", "due_at": start, "deleted_at": None},
                {"id": 2, "kind": "DATETIME", "due_at": start, "deleted_at": start},
                {"id": 3, "kind": "DAY", "due_at": None, "deleted_at": None},
            ],
        )
        with Operations.context(
            MigrationContext.configure(conn, opts={"target_metadata": Base.metadata})
        ):
            migration.upgrade()
        rows = conn.execute(sa.text("SELECT id, ends_at FROM reminders ORDER BY id")).all()
        assert datetime.fromisoformat(rows[0].ends_at) == datetime(2026, 8, 25, 0, 30, 45, 123456)
        assert rows[1].ends_at == rows[0].ends_at
        assert rows[2].ends_at is None
        for statement in (
            "UPDATE reminders SET ends_at = NULL WHERE id = 1",
            "UPDATE reminders SET ends_at = due_at WHERE id = 1",
            "UPDATE reminders SET ends_at = '2026-08-24 20:00:00' WHERE id = 1",
            "UPDATE reminders SET ends_at = '2026-08-24 20:00:00' WHERE id = 3",
        ):
            with pytest.raises(sa.exc.IntegrityError), conn.begin_nested():
                conn.execute(sa.text(statement))
        with pytest.raises(sa.exc.IntegrityError), conn.begin_nested():
            conn.execute(
                sa.text(
                    "INSERT INTO reminders (id, kind, due_at) "
                    "VALUES (4, 'DATETIME', '2026-08-24 10:00:00')"
                )
            )
        with Operations.context(
            MigrationContext.configure(conn, opts={"target_metadata": Base.metadata})
        ):
            migration.downgrade()
        assert "ends_at" not in {col["name"] for col in sa.inspect(conn).get_columns("reminders")}
    engine.dispose()
