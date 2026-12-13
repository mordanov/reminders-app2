"""Add and backfill notebook tabs."""

import uuid
from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "20261213_0011"
down_revision: str | None = "20261213_0010"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "notebooks",
        sa.Column("tabs", sa.JSON(), nullable=False, server_default=sa.text("'[]'")),
    )
    connection = op.get_bind()
    notebooks = sa.Table("notebooks", sa.MetaData(), autoload_with=connection)
    rows = connection.execute(sa.select(notebooks.c.id, notebooks.c.content)).all()
    for notebook_id, content in rows:
        connection.execute(
            notebooks.update()
            .where(notebooks.c.id == notebook_id)
            .values(
                tabs=[
                    {
                        "id": str(uuid.uuid4()),
                        "title": "Страница 1",
                        "content": content,
                        "position": 0,
                    }
                ]
            )
        )


def downgrade() -> None:
    op.drop_column("notebooks", "tabs")
