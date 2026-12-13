# Notebook Tabs Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let each notebook contain 1-20 named, ordered rich-text tabs.

**Architecture:** Store tabs as JSON on the existing notebook row, preserve the notebook version for optimistic concurrency, and keep the existing notebook endpoint.

**Tech Stack:** FastAPI, Pydantic, SQLAlchemy JSON, Alembic/PostgreSQL, React, Tiptap, Vitest, pytest.

---

### Task 1: Define notebook tab contracts

**Files:**
- Modify: `frontend/src/types.ts`
- Modify: `backend/app/schemas.py`
- Modify: `backend/app/models.py`

- [ ] **Step 1: Add `NotebookTab`**

```ts
export interface NotebookTab {
  id: string;
  title: string;
  content: string;
  position: number;
}
```

Add `tabs: NotebookTab[]` to `Notebook`, `NotebookUpdate`, and `NotebookOut`.

- [ ] **Step 2: Add Pydantic shape**

```py
class NotebookTabIn(BaseModel):
    id: uuid.UUID
    title: str = Field(min_length=1, max_length=100)
    content: str = ""
    position: int = Field(ge=0)
```

In `NotebookUpdate`, add:

```py
tabs: list[NotebookTabIn] | None = Field(default=None, min_length=1, max_length=20)
```

Add a model validator requiring unique IDs and contiguous positions.

- [ ] **Step 3: Add JSON storage**

```py
tabs: Mapped[list[dict[str, object]]] = mapped_column(
    JSON, nullable=False, default=list, server_default="[]"
)
```

- [ ] **Step 4: Verify types compile**

Run:

```bash
cd backend && python -m compileall -q app
cd frontend && npm run typecheck
```

Expected: compile/type errors identify fixtures and existing update payloads to adapt.

### Task 2: Add backend migration and validation tests

**Files:**
- Modify: `backend/tests/test_api.py`
- Create: `backend/alembic/versions/20261213_0011_notebook_tabs.py`

- [ ] **Step 1: Add failing notebook tab tests**

```py
async def test_notebook_tabs_are_persisted_and_validated(
    client: AsyncClient, alice_headers: dict[str, str]
):
    created = await client.post(
        "/api/notebooks",
        headers=alice_headers,
        json={"title": "Notes"},
    )
    assert created.status_code == 201
    tabs = created.json()["tabs"]
    assert tabs[0]["title"] == "Страница 1"

    invalid = await client.patch(
        f"/api/notebooks/{created.json()['id']}",
        headers=alice_headers,
        json={"version": created.json()["version"], "tabs": []},
    )
    assert invalid.status_code == 422

    valid_tabs = [
        {
            "id": "00000000-0000-0000-0000-000000000101",
            "title": "Ideas",
            "content": "<p>First</p>",
            "position": 0,
        },
        {
            "id": "00000000-0000-0000-0000-000000000102",
            "title": "Links",
            "content": "<p>Second</p>",
            "position": 1,
        },
    ]
    updated = await client.patch(
        f"/api/notebooks/{created.json()['id']}",
        headers=alice_headers,
        json={"version": created.json()["version"], "tabs": valid_tabs},
    )
    assert updated.status_code == 200
    assert [tab["position"] for tab in updated.json()["tabs"]] == [0, 1]
```

Add cases for 21 tabs, duplicate IDs, gaps in positions, and stale version 409.

- [ ] **Step 2: Run targeted tests**

Run: `cd backend && pytest tests/test_api.py -k notebook -q`
Expected: FAIL because no tabs exist.

- [ ] **Step 3: Create migration 0011**

Add JSON `tabs`. Backfill every row with:

```json
[
  {
    "id": "<generated UUID>",
    "title": "Страница 1",
    "content": "<existing content>",
    "position": 0
  }
]
```

Use PostgreSQL-safe UUID generation available in the migration and a portable
Python row loop through Alembic bindings if necessary. New notebooks are initialized
by the application with one tab.

- [ ] **Step 4: Verify migration downgrade**

Run project migration upgrade/downgrade test commands.
Expected: `content` remains intact and `tabs` is removed on downgrade.

### Task 3: Implement notebook tab API behavior

**Files:**
- Modify: `backend/app/api.py`
- Modify: `frontend/src/api/client.ts`
- Modify: `frontend/src/api/demo.ts`

- [ ] **Step 1: Initialize one tab on create**

```py
tabs=[{
    "id": str(uuid.uuid4()),
    "title": "Страница 1",
    "content": "",
    "position": 0,
}]
```

- [ ] **Step 2: Update tabs atomically**

When `payload.tabs` is present:

```py
notebook.tabs = [tab.model_dump(mode="json") for tab in payload.tabs]
notebook.content = notebook.tabs[0]["content"]
```

Keep title update and tabs update in the same versioned PATCH transaction.

- [ ] **Step 3: Update demo API**

Mirror one-tab initialization, full-tab replacement, and version increments.

- [ ] **Step 4: Run backend tests**

Run: `cd backend && pytest tests/test_api.py -k notebook -q`
Expected: PASS.

### Task 4: Add notebook tab UI tests

**Files:**
- Modify: `frontend/src/components/NotebookDialog.test.tsx`

- [ ] **Step 1: Add fixtures and failing interaction tests**

```tsx
it("adds, switches, renames, and deletes notebook tabs", async () => {
  const user = userEvent.setup();
  renderDialog({ notebook: { ...testNotebook, tabs: [firstTab, secondTab] } });
  expect(screen.getByRole("tab", { name: "Ideas" })).toHaveAttribute("aria-selected", "true");
  await user.click(screen.getByRole("button", { name: "Добавить вкладку" }));
  expect(screen.getAllByRole("tab")).toHaveLength(3);
  await user.click(screen.getByRole("tab", { name: "Links" }));
  expect(mockEditor.commands.setContent).toHaveBeenCalledWith(secondTab.content);
});
```

Add tests ensuring the last tab has no delete action and autosave sends the complete
ordered tabs array.

- [ ] **Step 2: Run the test**

Run: `cd frontend && npm test -- --run src/components/NotebookDialog.test.tsx`
Expected: FAIL because tab controls do not exist.

### Task 5: Implement horizontal tabs

**Files:**
- Modify: `frontend/src/components/NotebookDialog.tsx`
- Modify: `frontend/src/styles.css`
- Modify: `frontend/src/i18n.ts`

- [ ] **Step 1: Track active tab and ordered local state**

```tsx
const [tabs, setTabs] = useState(notebook.tabs);
const [activeTabId, setActiveTabId] = useState(tabs[0].id);
const [persistedNotebook, setPersistedNotebook] = useState(notebook);
```

Before switching, flush any pending debounce by calling the save mutation for the
current editor HTML and full tabs array. The mutation must call
`api.updateNotebook(persistedNotebook, payload)`.

- [ ] **Step 2: Render horizontal tab controls**

Each tab uses `role="tab"`, `aria-selected`, title, and rename/delete actions.
The `+` button appends `position = tabs.length`. A delete is disabled/hidden for
the only tab.

- [ ] **Step 3: Persist all tabs**

On editor update, replace only the active tab's `content`, then save:

```ts
updateNotebook.mutate({ tabs: nextTabs });
```

On success, store the returned notebook including its new version. On 409, invoke
the app error handler and invalidate `["notebooks"]`.

```tsx
onSuccess(updated) {
  setPersistedNotebook(updated);
  setTabs(updated.tabs);
  queryClient.setQueryData<Notebook[]>(["notebooks"], (current) =>
    current?.map((item) => item.id === updated.id ? updated : item) ?? [updated]
  );
}
```

- [ ] **Step 4: Add styles**

Add horizontal scroll, active tab styling, compact add button, and no layout shift in
the editor toolbar.

- [ ] **Step 5: Run all frontend checks**

Run:

```bash
cd frontend
npm test -- --run
npm run typecheck
npm run lint
```

Expected: all pass.

- [ ] **Step 6: Commit**

Run:

```bash
git add backend frontend
git commit -m "feat: add notebook tabs"
```
