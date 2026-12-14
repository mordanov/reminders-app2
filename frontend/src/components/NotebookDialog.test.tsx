import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "../api/client";
import "../i18n";
import { ApiError, type Notebook } from "../types";
import { NotebookDialog } from "./NotebookDialog";

// vi.hoisted runs before imports so mockEditor is available in vi.mock factory
const { mockEditor, onUpdateRef } = vi.hoisted(() => {
  const mockChain: Record<string, unknown> = {};
  [
    "focus",
    "toggleBold",
    "toggleItalic",
    "toggleUnderline",
    "toggleStrike",
    "toggleHeading",
    "toggleBulletList",
    "toggleOrderedList",
    "toggleBlockquote",
    "setFontFamily",
    "unsetFontFamily",
    "setColor",
    "setImage",
    "run",
  ].forEach((m) => {
    mockChain[m] = vi.fn(() => mockChain);
  });

  const mockEditor = {
    isActive: vi.fn(() => false),
    getAttributes: vi.fn(() => ({} as Record<string, string>)),
    chain: vi.fn(() => mockChain),
    commands: { setContent: vi.fn<(content: string) => void>() },
    getHTML: vi.fn(() => "<p></p>"),
  };

  // Captures the onUpdate callback so tests can trigger it
  const onUpdateRef = { current: undefined as ((args: { editor: typeof mockEditor }) => void) | undefined };

  return { mockEditor, onUpdateRef };
});

vi.mock("@tiptap/react", () => ({
  useEditor: vi.fn((config: { onUpdate?: (args: { editor: typeof mockEditor }) => void }) => {
    onUpdateRef.current = config?.onUpdate;
    return mockEditor;
  }),
  EditorContent: vi.fn(() => null),
}));

const testNotebook: Notebook = {
  id: "nb-test-1",
  owner_id: "user-demo",
  title: "My Test Notebook",
  content: "<p>Hello</p>",
  tabs: [{ id: "00000000-0000-0000-0000-000000000001", title: "Страница 1", content: "<p>Hello</p>", position: 0 }],
  position: 0,
  version: 1,
  created_at: "2026-09-05T00:00:00Z",
  updated_at: "2026-09-05T00:00:00Z",
};

const firstTab = { id: "00000000-0000-0000-0000-000000000101", title: "Ideas", content: "<p>First</p>", position: 0 };
const secondTab = { id: "00000000-0000-0000-0000-000000000102", title: "Links", content: "<p>Second</p>", position: 1 };
const notebookWithTabs: Notebook = { ...testNotebook, content: firstTab.content, tabs: [firstTab, secondTab] };

function renderDialog(
  overrides: {
    open?: boolean;
    onOpenChange?: (o: boolean) => void;
    onError?: (e: unknown) => void;
    notebook?: Notebook;
  } = {},
) {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const onOpenChange = overrides.onOpenChange ?? vi.fn();
  const onError = overrides.onError ?? vi.fn();
  return {
    onOpenChange,
    onError,
    ...render(
      <QueryClientProvider client={qc}>
        <NotebookDialog
          notebook={overrides.notebook ?? testNotebook}
          open={overrides.open ?? true}
          onOpenChange={onOpenChange}
          onError={onError}
        />
      </QueryClientProvider>,
    ),
  };
}

describe("NotebookDialog", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockEditor.isActive.mockReturnValue(false);
    mockEditor.getAttributes.mockReturnValue({});
    mockEditor.getHTML.mockReturnValue("<p></p>");
    mockEditor.commands.setContent.mockImplementation((content) => { mockEditor.getHTML.mockReturnValue(content); });
  });

  it("renders the notebook title", () => {
    renderDialog();
    expect(screen.getByRole("heading", { name: testNotebook.title })).toBeInTheDocument();
  });

  it("renders toolbar formatting buttons", () => {
    renderDialog();
    expect(screen.getByTitle("Жирный")).toBeInTheDocument();
    expect(screen.getByTitle("Курсив")).toBeInTheDocument();
    expect(screen.getByTitle("Подчёркнутый")).toBeInTheDocument();
    expect(screen.getByTitle("Зачёркнутый")).toBeInTheDocument();
    expect(screen.getByTitle("H1")).toBeInTheDocument();
    expect(screen.getByTitle("H2")).toBeInTheDocument();
    expect(screen.getByTitle("H3")).toBeInTheDocument();
  });

  it("enters title edit mode and shows input with current title", () => {
    renderDialog();
    fireEvent.click(screen.getByRole("button", { name: "Изменить" }));
    expect(screen.getByRole("textbox")).toHaveValue(testNotebook.title);
  });

  it("saves updated title on Enter", async () => {
    const updateSpy = vi
      .spyOn(api, "updateNotebook")
      .mockResolvedValue({ ...testNotebook, title: "Updated Title", version: 2 });
    renderDialog();
    fireEvent.click(screen.getByRole("button", { name: "Изменить" }));
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "Updated Title" } });
    fireEvent.keyDown(screen.getByRole("textbox"), { key: "Enter" });
    await waitFor(() =>
      expect(updateSpy).toHaveBeenCalledWith(testNotebook, { title: "Updated Title" }),
    );
  });

  it("saves updated title on save button click", async () => {
    const updateSpy = vi
      .spyOn(api, "updateNotebook")
      .mockResolvedValue({ ...testNotebook, title: "Saved Title", version: 2 });
    renderDialog();
    fireEvent.click(screen.getByRole("button", { name: "Изменить" }));
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "Saved Title" } });
    fireEvent.click(screen.getByRole("button", { name: "Сохранить" }));
    await waitFor(() =>
      expect(updateSpy).toHaveBeenCalledWith(testNotebook, { title: "Saved Title" }),
    );
  });

  it("does not call updateNotebook when title is unchanged", async () => {
    const updateSpy = vi.spyOn(api, "updateNotebook");
    renderDialog();
    fireEvent.click(screen.getByRole("button", { name: "Изменить" }));
    fireEvent.keyDown(screen.getByRole("textbox"), { key: "Enter" });
    expect(updateSpy).not.toHaveBeenCalled();
  });

  it("discards changes on Escape and restores original title", () => {
    renderDialog();
    fireEvent.click(screen.getByRole("button", { name: "Изменить" }));
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "Should not save" } });
    fireEvent.keyDown(screen.getByRole("textbox"), { key: "Escape" });
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: testNotebook.title })).toBeInTheDocument();
  });

  it("calls onOpenChange(false) when close button is clicked", () => {
    const onOpenChange = vi.fn();
    renderDialog({ onOpenChange });
    fireEvent.click(screen.getByRole("button", { name: "Закрыть" }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("flushes edited tabs on close and waits for the save", async () => {
    let resolveSave!: (notebook: Notebook) => void;
    const updateSpy = vi.spyOn(api, "updateNotebook").mockImplementation(() => new Promise((resolve) => { resolveSave = resolve; }));
    const { onOpenChange } = renderDialog({ notebook: notebookWithTabs });
    mockEditor.getHTML.mockReturnValue("<p>Close draft</p>");
    act(() => { onUpdateRef.current?.({ editor: mockEditor }); });
    fireEvent.click(screen.getByRole("button", { name: "Закрыть" }));
    await waitFor(() => expect(updateSpy).toHaveBeenCalledWith(notebookWithTabs, {
      tabs: [{ ...firstTab, content: "<p>Close draft</p>" }, secondTab],
    }));
    expect(onOpenChange).not.toHaveBeenCalledWith(false);
    await act(async () => { resolveSave({ ...notebookWithTabs, version: 2 }); });
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
  });

  it("starts a pending save if the dialog unmounts", async () => {
    const updateSpy = vi.spyOn(api, "updateNotebook").mockResolvedValue(notebookWithTabs);
    const { unmount } = renderDialog({ notebook: notebookWithTabs });
    mockEditor.getHTML.mockReturnValue("<p>Unmount draft</p>");
    act(() => { onUpdateRef.current?.({ editor: mockEditor }); });
    unmount();
    await waitFor(() => expect(updateSpy).toHaveBeenCalledWith(notebookWithTabs, {
      tabs: [{ ...firstTab, content: "<p>Unmount draft</p>" }, secondTab],
    }));
  });

  it("keeps the dialog open when its close save fails", async () => {
    const conflict = new ApiError(409, "stale notebook version");
    vi.spyOn(api, "updateNotebook").mockRejectedValue(conflict);
    const { onOpenChange, onError } = renderDialog({ notebook: notebookWithTabs });
    mockEditor.getHTML.mockReturnValue("<p>Unsaved</p>");
    act(() => { onUpdateRef.current?.({ editor: mockEditor }); });
    fireEvent.click(screen.getByRole("button", { name: "Закрыть" }));
    await waitFor(() => expect(onError).toHaveBeenCalledWith(conflict));
    expect(onOpenChange).not.toHaveBeenCalledWith(false);
    expect(screen.getByRole("tab", { name: "Ideas" })).toHaveAttribute("aria-selected", "true");
  });

  it("flushes pending edits after an in-flight save using its new version", async () => {
    let resolveFirst!: (notebook: Notebook) => void;
    let resolveSecond!: (notebook: Notebook) => void;
    const saved = { ...notebookWithTabs, version: 2, title: "Renamed" };
    const updateSpy = vi.spyOn(api, "updateNotebook")
      .mockImplementationOnce(() => new Promise((resolve) => { resolveFirst = resolve; }))
      .mockImplementationOnce(() => new Promise((resolve) => { resolveSecond = resolve; }));
    const { onOpenChange } = renderDialog({ notebook: notebookWithTabs });
    fireEvent.click(screen.getByRole("button", { name: "Изменить" }));
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "Renamed" } });
    fireEvent.keyDown(screen.getByRole("textbox"), { key: "Enter" });
    await waitFor(() => expect(updateSpy).toHaveBeenCalledTimes(1));
    mockEditor.getHTML.mockReturnValue("<p>Latest</p>");
    act(() => { onUpdateRef.current?.({ editor: mockEditor }); });
    fireEvent.click(screen.getByRole("button", { name: "Закрыть" }));
    expect(onOpenChange).not.toHaveBeenCalledWith(false);
    await act(async () => { resolveFirst(saved); });
    await waitFor(() => expect(updateSpy).toHaveBeenLastCalledWith(saved, {
      tabs: [{ ...firstTab, content: "<p>Latest</p>" }, secondTab],
    }));
    expect(onOpenChange).not.toHaveBeenCalledWith(false);
    await act(async () => { resolveSecond({ ...saved, version: 3 }); });
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
  });

  it("renders font family select and color input in toolbar", () => {
    renderDialog();
    expect(screen.getByTitle("Шрифт")).toBeInTheDocument();
    expect(screen.getByTitle("Цвет текста")).toBeInTheDocument();
  });

  it("renders insert image button", () => {
    renderDialog();
    expect(screen.getByTitle("Вставить изображение")).toBeInTheDocument();
  });

  it("fires bold on toolbar button mousedown", () => {
    renderDialog();
    fireEvent.mouseDown(screen.getByTitle("Жирный"));
    expect(mockEditor.chain).toHaveBeenCalled();
  });

  it("fires italic on toolbar button mousedown", () => {
    renderDialog();
    fireEvent.mouseDown(screen.getByTitle("Курсив"));
    expect(mockEditor.chain).toHaveBeenCalled();
  });

  it("fires underline on toolbar button mousedown", () => {
    renderDialog();
    fireEvent.mouseDown(screen.getByTitle("Подчёркнутый"));
    expect(mockEditor.chain).toHaveBeenCalled();
  });

  it("fires strikethrough on toolbar button mousedown", () => {
    renderDialog();
    fireEvent.mouseDown(screen.getByTitle("Зачёркнутый"));
    expect(mockEditor.chain).toHaveBeenCalled();
  });

  it("fires H1 heading on toolbar button mousedown", () => {
    renderDialog();
    fireEvent.mouseDown(screen.getByTitle("H1"));
    expect(mockEditor.chain).toHaveBeenCalled();
  });

  it("fires bullet list on toolbar button mousedown", () => {
    renderDialog();
    fireEvent.mouseDown(screen.getByTitle("Маркированный список"));
    expect(mockEditor.chain).toHaveBeenCalled();
  });

  it("fires ordered list on toolbar button mousedown", () => {
    renderDialog();
    fireEvent.mouseDown(screen.getByTitle("Нумерованный список"));
    expect(mockEditor.chain).toHaveBeenCalled();
  });

  it("fires blockquote on toolbar button mousedown", () => {
    renderDialog();
    fireEvent.mouseDown(screen.getByTitle("Цитата"));
    expect(mockEditor.chain).toHaveBeenCalled();
  });

  it("changes font family via select", () => {
    renderDialog();
    const select = screen.getByTitle("Шрифт");
    fireEvent.change(select, { target: { value: "Georgia, serif" } });
    expect(mockEditor.chain).toHaveBeenCalled();
  });

  it("unsets font family when default option selected", () => {
    renderDialog();
    const select = screen.getByTitle("Шрифт");
    fireEvent.change(select, { target: { value: "" } });
    expect(mockEditor.chain).toHaveBeenCalled();
  });

  it("changes text color via color input", () => {
    renderDialog();
    const colorInput = screen.getByTitle("Цвет текста").querySelector("input[type='color']")!;
    fireEvent.change(colorInput, { target: { value: "#ff0000" } });
    expect(mockEditor.chain).toHaveBeenCalled();
  });

  it("opens image prompt and inserts image", () => {
    const promptSpy = vi.spyOn(window, "prompt").mockReturnValue("https://example.com/img.png");
    renderDialog();
    fireEvent.mouseDown(screen.getByTitle("Вставить изображение"));
    expect(promptSpy).toHaveBeenCalled();
    expect(mockEditor.chain).toHaveBeenCalled();
  });

  it("does nothing when image prompt is cancelled", () => {
    vi.spyOn(window, "prompt").mockReturnValue(null);
    mockEditor.chain.mockClear();
    renderDialog();
    fireEvent.mouseDown(screen.getByTitle("Вставить изображение"));
    // chain is not called when prompt returns null
    expect(mockEditor.chain).not.toHaveBeenCalled();
  });

  it("saves title on blur", async () => {
    const updateSpy = vi
      .spyOn(api, "updateNotebook")
      .mockResolvedValue({ ...testNotebook, title: "Blurred Title", version: 2 });
    renderDialog();
    fireEvent.click(screen.getByRole("button", { name: "Изменить" }));
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "Blurred Title" } });
    fireEvent.blur(screen.getByRole("textbox"));
    await waitFor(() =>
      expect(updateSpy).toHaveBeenCalledWith(testNotebook, { title: "Blurred Title" }),
    );
  });

  it("auto-saves editor content after 800ms debounce", async () => {
    vi.useFakeTimers();
    const updateSpy = vi
      .spyOn(api, "updateNotebook")
      .mockResolvedValue({ ...testNotebook, tabs: [{ ...testNotebook.tabs[0], content: "<p>new content</p>" }], version: 2 });
    renderDialog();
    mockEditor.getHTML.mockReturnValue("<p>new content</p>");
    onUpdateRef.current?.({ editor: mockEditor });
    vi.advanceTimersByTime(800);
    vi.useRealTimers();
    await waitFor(() =>
      expect(updateSpy).toHaveBeenCalledWith(testNotebook, {
        tabs: [{ ...testNotebook.tabs[0], content: "<p>new content</p>" }],
      }),
    );
  });

  it("renders an ordered horizontal tablist with the first tab selected", () => {
    renderDialog({ notebook: notebookWithTabs });
    expect(screen.getByRole("tablist")).not.toHaveAttribute("aria-orientation", "vertical");
    expect(screen.getAllByRole("tab").map((tab) => tab.textContent)).toEqual(["Ideas", "Links"]);
    expect(screen.getByRole("tab", { name: "Ideas" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tab", { name: "Links" })).toHaveAttribute("aria-selected", "false");
  });

  it("links the selected tab to its editor panel", async () => {
    const user = userEvent.setup();
    renderDialog({ notebook: notebookWithTabs });
    const ideas = screen.getByRole("tab", { name: "Ideas" });
    const links = screen.getByRole("tab", { name: "Links" });
    expect(ideas).toHaveAttribute("id", `notebook-tab-${firstTab.id}`);
    expect(ideas).toHaveAttribute("aria-controls", `notebook-tabpanel-${firstTab.id}`);
    expect(ideas).toHaveAttribute("tabindex", "0");
    expect(links).not.toHaveAttribute("aria-controls");
    expect(links).toHaveAttribute("tabindex", "-1");
    expect(screen.getByRole("tabpanel", { name: "Ideas" })).toHaveAttribute("id", ideas.getAttribute("aria-controls"));
    await user.click(links);
    expect(screen.getByRole("tabpanel", { name: "Links" })).toHaveAttribute("id", links.getAttribute("aria-controls"));
    expect(links).toHaveAttribute("tabindex", "0");
    expect(ideas).toHaveAttribute("tabindex", "-1");
    expect(ideas).not.toHaveAttribute("aria-controls");
    expect(links).toHaveAttribute("aria-controls", `notebook-tabpanel-${secondTab.id}`);
    await user.click(screen.getAllByRole("button", { name: /переименовать вкладку/i })[1]);
    expect(screen.getByRole("tabpanel", { name: "Links" })).toBeInTheDocument();
  });

  it("selects and focuses tabs with arrow keys, Home and End", async () => {
    const user = userEvent.setup();
    const third = { id: "00000000-0000-0000-0000-000000000103", title: "Notes", content: "<p>Notes</p>", position: 2 };
    renderDialog({ notebook: { ...notebookWithTabs, tabs: [firstTab, secondTab, third] } });
    const ideas = screen.getByRole("tab", { name: "Ideas" });
    const links = screen.getByRole("tab", { name: "Links" });
    const notes = screen.getByRole("tab", { name: "Notes" });
    ideas.focus();
    await user.keyboard("{ArrowLeft}");
    expect(notes).toHaveFocus();
    expect(notes).toHaveAttribute("aria-selected", "true");
    expect(mockEditor.commands.setContent).toHaveBeenLastCalledWith(third.content);
    await user.keyboard("{ArrowRight}");
    expect(ideas).toHaveFocus();
    expect(ideas).toHaveAttribute("aria-selected", "true");
    await user.keyboard("{ArrowRight}");
    expect(links).toHaveFocus();
    expect(links).toHaveAttribute("aria-selected", "true");
    await user.keyboard("{End}");
    expect(notes).toHaveFocus();
    expect(notes).toHaveAttribute("aria-selected", "true");
    await user.keyboard("{Home}");
    expect(ideas).toHaveFocus();
    expect(ideas).toHaveAttribute("aria-selected", "true");
  });

  it("adds a tab and selects it", async () => {
    const user = userEvent.setup();
    renderDialog({ notebook: notebookWithTabs });
    await user.click(screen.getByRole("button", { name: "Добавить вкладку" }));
    const tabs = screen.getAllByRole("tab");
    expect(tabs).toHaveLength(3);
    expect(tabs[2]).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tab", { name: "Ideas" })).toHaveAttribute("aria-selected", "false");
  });

  it("switches to the selected tab's editor content", async () => {
    const user = userEvent.setup();
    renderDialog({ notebook: notebookWithTabs });
    mockEditor.commands.setContent.mockClear();
    await user.click(screen.getByRole("tab", { name: "Links" }));
    expect(screen.getByRole("tab", { name: "Links" })).toHaveAttribute("aria-selected", "true");
    expect(mockEditor.commands.setContent).toHaveBeenCalledWith(secondTab.content);
  });

  it("renames a tab", async () => {
    const user = userEvent.setup();
    renderDialog({ notebook: notebookWithTabs });
    await user.click(screen.getAllByRole("button", { name: /переименовать вкладку/i })[0]);
    const input = screen.getByRole("textbox");
    await user.clear(input);
    await user.type(input, "Projects{Enter}");
    expect(screen.getByRole("tab", { name: "Projects" })).toBeInTheDocument();
    expect(screen.queryByRole("tab", { name: "Ideas" })).not.toBeInTheDocument();
  });

  it("deletes a non-last tab and selects its neighbor", async () => {
    const user = userEvent.setup();
    renderDialog({ notebook: notebookWithTabs });
    await user.click(screen.getAllByRole("button", { name: /удалить вкладку/i })[0]);
    expect(screen.queryByRole("tab", { name: "Ideas" })).not.toBeInTheDocument();
    expect(screen.getAllByRole("tab")).toHaveLength(1);
    expect(screen.getByRole("tab", { name: "Links" })).toHaveAttribute("aria-selected", "true");
    expect(mockEditor.commands.setContent).toHaveBeenCalledWith(secondTab.content);
  });

  it("does not offer an enabled delete action for the last tab", () => {
    renderDialog({ notebook: { ...notebookWithTabs, tabs: [firstTab] } });
    expect(screen.getByRole("tab", { name: "Ideas" })).toBeInTheDocument();
    for (const button of screen.queryAllByRole("button", { name: /удалить вкладку/i })) {
      expect(button).toBeDisabled();
    }
  });

  it("autosaves the complete ordered tabs with only the active content updated", async () => {
    const user = userEvent.setup();
    const updateSpy = vi.spyOn(api, "updateNotebook").mockResolvedValue(notebookWithTabs);
    renderDialog({ notebook: notebookWithTabs });
    await user.click(screen.getByRole("tab", { name: "Links" }));
    mockEditor.getHTML.mockReturnValue("<p>Edited links</p>");
    act(() => { onUpdateRef.current?.({ editor: mockEditor }); });
    await waitFor(() => expect(updateSpy).toHaveBeenCalledWith(notebookWithTabs, {
      tabs: [firstTab, { ...secondTab, content: "<p>Edited links</p>" }],
    }), { timeout: 2000 });
  });

  it("reports a stale save without dropping local tabs or their content", async () => {
    const user = userEvent.setup();
    const conflict = new ApiError(409, "stale notebook version");
    const updateSpy = vi.spyOn(api, "updateNotebook").mockRejectedValue(conflict);
    const { onError } = renderDialog({ notebook: notebookWithTabs });
    await user.click(screen.getByRole("button", { name: "Добавить вкладку" }));
    const addedTab = screen.getAllByRole("tab")[2];
    const addedTitle = addedTab.textContent;
    mockEditor.getHTML.mockReturnValue("<p>Unsaved draft</p>");
    act(() => { onUpdateRef.current?.({ editor: mockEditor }); });
    await waitFor(() => expect(onError).toHaveBeenCalledWith(conflict), { timeout: 2000 });
    expect(updateSpy).toHaveBeenCalledWith(notebookWithTabs, {
      tabs: [firstTab, secondTab, expect.objectContaining({ title: addedTitle, content: "<p>Unsaved draft</p>", position: 2 })],
    });
    expect(screen.getAllByRole("tab")).toHaveLength(3);
    expect(screen.getByRole("tab", { name: addedTitle ?? "" })).toHaveAttribute("aria-selected", "true");
    await user.click(screen.getByRole("tab", { name: "Ideas" }));
    await user.click(screen.getByRole("tab", { name: addedTitle ?? "" }));
    expect(mockEditor.commands.setContent).toHaveBeenLastCalledWith("<p>Unsaved draft</p>");
  });
  it("keeps unsaved edits across switches and serializes saves with the latest version", async () => {
    const user = userEvent.setup();
    let resolveFirst!: (value: Notebook) => void;
    const updated = { ...notebookWithTabs, version: 2, tabs: [{ ...firstTab, content: "<p>Draft</p>" }, secondTab] };
    const updateSpy = vi.spyOn(api, "updateNotebook")
      .mockImplementationOnce(() => new Promise((resolve) => { resolveFirst = resolve; }))
      .mockResolvedValueOnce({ ...updated, version: 3 });
    renderDialog({ notebook: notebookWithTabs });
    mockEditor.getHTML.mockReturnValue("<p>Draft</p>");
    act(() => { onUpdateRef.current?.({ editor: mockEditor }); });
    await user.click(screen.getByRole("tab", { name: "Links" }));
    await waitFor(() => expect(updateSpy).toHaveBeenCalled(), { timeout: 2000 });
    await user.click(screen.getByRole("button", { name: "Изменить" }));
    await user.clear(screen.getByRole("textbox"));
    await user.type(screen.getByRole("textbox"), "New title{Enter}");
    expect(updateSpy).toHaveBeenCalledTimes(1);
    await act(async () => { resolveFirst(updated); });
    await waitFor(() => expect(updateSpy).toHaveBeenLastCalledWith(updated, { title: "New title" }));
    await user.click(screen.getByRole("tab", { name: "Ideas" }));
    expect(mockEditor.commands.setContent).toHaveBeenLastCalledWith("<p>Draft</p>");
  });

  it("disables adding a twenty-first tab", () => {
    const tabs = Array.from({ length: 20 }, (_, position) => ({
      ...firstTab, id: `00000000-0000-4000-8000-${String(position).padStart(12, "0")}`, title: `Tab ${position}`, position,
    }));
    renderDialog({ notebook: { ...testNotebook, tabs } });
    expect(screen.getByRole("button", { name: "Добавить вкладку" })).toBeDisabled();
  });

  it("preserves newer edits when an earlier tab save completes", async () => {
    const user = userEvent.setup();
    let resolveFirst!: (value: Notebook) => void;
    const saved = { ...notebookWithTabs, version: 2, tabs: [{ ...firstTab, content: "<p>First edit</p>" }, secondTab] };
    const updateSpy = vi.spyOn(api, "updateNotebook")
      .mockImplementationOnce(() => new Promise((resolve) => { resolveFirst = resolve; }))
      .mockResolvedValueOnce({ ...saved, version: 3 });
    renderDialog({ notebook: notebookWithTabs });
    mockEditor.getHTML.mockReturnValue("<p>First edit</p>");
    act(() => { onUpdateRef.current?.({ editor: mockEditor }); });
    await waitFor(() => expect(updateSpy).toHaveBeenCalled(), { timeout: 2000 });
    await user.click(screen.getByRole("tab", { name: "Links" }));
    mockEditor.getHTML.mockReturnValue("<p>Later edit</p>");
    act(() => { onUpdateRef.current?.({ editor: mockEditor }); });
    await act(async () => { resolveFirst(saved); });
    expect(screen.getByRole("tab", { name: "Links" })).toHaveAttribute("aria-selected", "true");
    await waitFor(() => expect(updateSpy).toHaveBeenLastCalledWith(saved, {
      tabs: [{ ...firstTab, content: "<p>First edit</p>" }, { ...secondTab, content: "<p>Later edit</p>" }],
    }), { timeout: 2000 });
  });

  it("creates a valid UUID when randomUUID is unavailable", async () => {
    const user = userEvent.setup();
    const randomUUID = vi.spyOn(crypto, "randomUUID").mockImplementation(undefined as never);
    const updateSpy = vi.spyOn(api, "updateNotebook").mockResolvedValue(notebookWithTabs);
    try {
      renderDialog({ notebook: notebookWithTabs });
      await user.click(screen.getByRole("button", { name: "Добавить вкладку" }));
      await waitFor(() => expect(updateSpy).toHaveBeenCalled(), { timeout: 2000 });
      const added = updateSpy.mock.calls[0][1].tabs![2];
      expect(added.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    } finally { randomUUID.mockRestore(); }
  });

});
