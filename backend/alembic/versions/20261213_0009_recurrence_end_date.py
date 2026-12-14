"""Persist inclusive recurrence end dates."""

from collections.abc import Sequence
from datetime import UTC, date
from zoneinfo import ZoneInfo

import sqlalchemy as sa

from alembic import op
from app.config import Settings

revision: str = "20261213_0009"
down_revision: str | None = "20261213_0008"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

CONSTRAINT = "ck_reminders_reminder_recurrence_shape"


def recurrence_shape(minimum: int, maximum: int) -> str:
    return (
        "(series_id IS NULL AND recurrence_period IS NULL AND recurrence_index IS NULL "
        "AND recurrence_count IS NULL) OR "
        "(series_id IS NOT NULL AND recurrence_period IS NOT NULL "
        "AND recurrence_index IS NOT NULL AND recurrence_count IS NOT NULL "
        f"AND recurrence_count BETWEEN {minimum} AND {maximum} "
        "AND recurrence_index >= 0 AND recurrence_index < recurrence_count)"
    )


def upgrade() -> None:
    connection = op.get_bind()
    constraints = {
        item["name"] for item in sa.inspect(connection).get_check_constraints("reminders")
    }
    previous_name = (
        f"ck_reminders_{CONSTRAINT}" if f"ck_reminders_{CONSTRAINT}" in constraints else CONSTRAINT
    )
    with op.batch_alter_table("reminders") as batch_op:
        batch_op.add_column(sa.Column("recurrence_end_date", sa.Date(), nullable=True))
        batch_op.drop_constraint(op.f(previous_name), type_="check")
        batch_op.create_check_constraint(op.f(CONSTRAINT), recurrence_shape(1, 1000))

    reminders = sa.Table("reminders", sa.MetaData(), autoload_with=connection)
    rows = connection.execute(
        sa.select(
            reminders.c.series_id, reminders.c.due_date, reminders.c.due_at, reminders.c.deleted_at
        ).where(reminders.c.series_id.is_not(None))
    )
    ends: dict[object, tuple[bool, date]] = {}
    timezone = ZoneInfo(Settings().app_timezone)
    for series_id, due_date, due_at, deleted_at in rows:
        if due_date is None:
            if due_at.tzinfo is None:
                due_at = due_at.replace(tzinfo=UTC)
            due_date = due_at.astimezone(timezone).date()
        candidate = (deleted_at is None, due_date)
        if series_id not in ends or candidate > ends[series_id]:
            ends[series_id] = candidate
    for series_id, (_, end_date) in ends.items():
        connection.execute(
            reminders.update()
            .where(reminders.c.series_id == series_id)
            .values(recurrence_end_date=end_date)
        )


def downgrade() -> None:
    connection = op.get_bind()
    incompatible = connection.execute(
        sa.text(
            "SELECT 1 FROM reminders WHERE recurrence_count < 2 OR recurrence_count > 100 LIMIT 1"
        )
    ).first()
    if incompatible:
        raise RuntimeError(
            "Cannot downgrade: recurrence counts must be between 2 and 100; "
            "resolve incompatible reminders before retrying."
        )
    with op.batch_alter_table("reminders") as batch_op:
        batch_op.drop_constraint(op.f(CONSTRAINT), type_="check")
        batch_op.create_check_constraint(
            op.f(f"ck_reminders_{CONSTRAINT}"), recurrence_shape(2, 100)
        )
        batch_op.drop_column("recurrence_end_date")
