"""Add reminder recurrence series metadata."""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "20261213_0008"
down_revision: str | None = "20260906_0007"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("reminders", sa.Column("series_id", sa.Uuid(), nullable=True))
    op.add_column(
        "reminders",
        sa.Column(
            "recurrence_period",
            sa.Enum(
                "DAILY",
                "WEEKDAYS",
                "WEEKLY",
                "BIWEEKLY",
                "MONTHLY",
                name="recurrenceperiod",
                native_enum=False,
            ),
            nullable=True,
        ),
    )
    op.add_column("reminders", sa.Column("recurrence_index", sa.Integer(), nullable=True))
    op.add_column("reminders", sa.Column("recurrence_count", sa.Integer(), nullable=True))
    op.create_index("ix_reminders_series_id", "reminders", ["series_id"])
    op.create_index(
        "ix_reminders_series_index", "reminders", ["series_id", "recurrence_index"]
    )
    with op.batch_alter_table("reminders") as batch_op:
        batch_op.create_check_constraint(
            "ck_reminders_reminder_recurrence_shape",
            "(series_id IS NULL AND recurrence_period IS NULL AND recurrence_index IS NULL "
            "AND recurrence_count IS NULL) OR "
            "(series_id IS NOT NULL AND recurrence_period IS NOT NULL "
            "AND recurrence_index IS NOT NULL AND recurrence_count IS NOT NULL "
            "AND recurrence_count BETWEEN 2 AND 100 "
            "AND recurrence_index >= 0 AND recurrence_index < recurrence_count)",
        )


def downgrade() -> None:
    with op.batch_alter_table("reminders") as batch_op:
        batch_op.drop_constraint(
            "ck_reminders_reminder_recurrence_shape", type_="check"
        )
    op.drop_index("ix_reminders_series_index", table_name="reminders")
    op.drop_index("ix_reminders_series_id", table_name="reminders")
    op.drop_column("reminders", "recurrence_count")
    op.drop_column("reminders", "recurrence_index")
    op.drop_column("reminders", "recurrence_period")
    op.drop_column("reminders", "series_id")
