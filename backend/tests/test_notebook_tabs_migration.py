from __future__ import annotations

import importlib.util
import json
import uuid
from pathlib import Path

import sqlalchemy as sa
from alembic.migration import MigrationContext
from alembic.operations import Operations


def test_notebook_tabs_migration_backfills_content_and_downgrades() -> None:
    path = Path(__file__).parents[1] / "alembic/versions/20261213_0011_notebook_tabs.py"
    spec = importlib.util.spec_from_file_location("notebook_tabs_migration", path)
    assert spec and spec.loader
    migration = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(migration)

    engine = sa.create_engine("sqlite://")
    metadata = sa.MetaData()
    notebooks = sa.Table(
        "notebooks",
        metadata,
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("content", sa.Text(), nullable=False),
    )
    metadata.create_all(engine)
    notebook_ids = [uuid.uuid4(), uuid.uuid4()]
    content = ["<p>Existing notes</p>", ""]

    with engine.begin() as connection:
        connection.execute(
            notebooks.insert(),
            [
                {"id": notebook_id, "content": notebook_content}
                for notebook_id, notebook_content in zip(notebook_ids, content, strict=True)
            ],
        )
        with Operations.context(MigrationContext.configure(connection)):
            migration.upgrade()

        rows = connection.execute(
            sa.text("SELECT id, content, tabs FROM notebooks ORDER BY id")
        ).all()
        assert len(rows) == 2
        tab_ids = set()
        for notebook_id, notebook_content, serialized_tabs in rows:
            tabs = json.loads(serialized_tabs)
            assert len(tabs) == 1
            tab = tabs[0]
            tab_ids.add(uuid.UUID(tab["id"]))
            assert tab["title"] == "Страница 1"
            assert tab["content"] == notebook_content
            assert tab["position"] == 0
            assert uuid.UUID(notebook_id) in notebook_ids
        assert len(tab_ids) == 2
        assert {row.content for row in rows} == set(content)

        with Operations.context(MigrationContext.configure(connection)):
            migration.downgrade()
        column_names = {
            column["name"] for column in sa.inspect(connection).get_columns("notebooks")
        }
        assert "tabs" not in column_names
        preserved_content = set(connection.execute(sa.select(notebooks.c.content)).scalars())
        assert preserved_content == set(content)

    engine.dispose()
