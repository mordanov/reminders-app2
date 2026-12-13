"""Add nullable reminder interval ends for staged rollout."""

from collections.abc import Sequence
from datetime import timedelta

import sqlalchemy as sa

from alembic import op

revision: str = "20261213_0010"
down_revision: str | None = "20261213_0009"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

CONSTRAINT = "ck_reminders_reminder_interval_shape"


def upgrade() -> None:
    op.add_column("reminders", sa.Column("ends_at", sa.DateTime(timezone=True), nullable=True))
    connection = op.get_bind()
    reminders = sa.Table("reminders", sa.MetaData(), autoload_with=connection)
    rows = connection.execute(
        sa.select(reminders.c.id, reminders.c.due_at).where(reminders.c.kind == "DATETIME")
    ).all()
    for reminder_id, due_at in rows:
        connection.execute(
            reminders.update()
            .where(reminders.c.id == reminder_id)
            .values(ends_at=due_at + timedelta(hours=1))
        )
    with op.batch_alter_table("reminders") as batch_op:
        batch_op.create_check_constraint(
            op.f(CONSTRAINT),
            "(kind = 'DAY' AND ends_at IS NULL) OR "
            "(kind = 'DATETIME' AND ends_at IS NOT NULL AND ends_at > due_at)",
        )


def downgrade() -> None:
    with op.batch_alter_table("reminders") as batch_op:
        batch_op.drop_constraint(op.f(CONSTRAINT), type_="check")
        batch_op.drop_column("ends_at")
