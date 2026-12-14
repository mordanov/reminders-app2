from __future__ import annotations

import uuid

import pytest
from pydantic import ValidationError

from app import schemas


def tab(position: int) -> dict[str, object]:
    return {"id": str(uuid.UUID(int=position + 1)), "title": "Notes", "position": position}


def test_notebook_tabs_accept_valid_bounds_and_default_content() -> None:
    single = schemas.NotebookTabsIn(tabs=[tab(0)])
    assert single.tabs[0].content == ""
    assert len(schemas.NotebookTabsIn(tabs=[tab(i) for i in range(20)]).tabs) == 20
    output = schemas.NotebookTabOut.model_validate(single.tabs[0].model_dump())
    assert output.id == single.tabs[0].id


@pytest.mark.parametrize(
    "tabs",
    [
        [],
        [tab(i) for i in range(21)],
        [tab(0), {**tab(1), "id": tab(0)["id"]}],
        [tab(0), tab(2)],
        [tab(0), {**tab(1), "position": 0}],
        [{**tab(0), "position": -1}],
        [{**tab(0), "title": ""}],
        [{**tab(0), "title": "x" * 101}],
        [{**tab(0), "id": "not-a-uuid"}],
    ],
)
def test_notebook_tabs_reject_invalid_contracts(tabs: list[dict[str, object]]) -> None:
    with pytest.raises(ValidationError):
        schemas.NotebookTabsIn(tabs=tabs)


async def test_existing_notebook_content_updates_remain_compatible(client, alice_headers) -> None:
    created = await client.post("/api/notebooks", headers=alice_headers, json={"title": "Notes"})
    assert created.status_code == 201, created.text
    notebook = created.json()
    assert notebook["content"] == ""
    assert notebook["tabs"] == [
        {"id": notebook["tabs"][0]["id"], "title": "Страница 1", "content": "", "position": 0}
    ]

    updated = await client.patch(
        f"/api/notebooks/{notebook['id']}",
        headers=alice_headers,
        json={"version": notebook["version"], "content": "<p>Notes</p>"},
    )
    assert updated.status_code == 200, updated.text
    assert updated.json()["content"] == "<p>Notes</p>"
    assert updated.json()["tabs"][0]["content"] == "<p>Notes</p>"

    listed = await client.get("/api/notebooks", headers=alice_headers)
    assert listed.status_code == 200, listed.text
    assert listed.json()[0]["content"] == "<p>Notes</p>"
    assert listed.json()[0]["tabs"][0]["content"] == "<p>Notes</p>"
