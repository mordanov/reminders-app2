import { useCallback, useEffect, useRef, useState } from "react";
import { Check, Image, PencilSimple, Plus, Trash, TextB, TextItalic, TextStrikethrough, TextUnderline, X } from "@phosphor-icons/react";
import * as RadixDialog from "@radix-ui/react-dialog";
import { Color } from "@tiptap/extension-color";
import FontFamily from "@tiptap/extension-font-family";
import Highlight from "@tiptap/extension-highlight";
import TiptapImage from "@tiptap/extension-image";
import { TextStyle } from "@tiptap/extension-text-style";
import Underline from "@tiptap/extension-underline";
import { EditorContent, useEditor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { api } from "../api/client";
import { ApiError, type Notebook, type NotebookTab, type NotebookUpdate } from "../types";

interface NotebookDialogProps {
  notebook: Notebook;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onError: (error: unknown) => void;
}

function MenuButton({
  active,
  title,
  onClick,
  children,
}: {
  active?: boolean;
  title: string;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      title={title}
      className={`notebook-menu-btn${active ? " is-active" : ""}`}
      onMouseDown={(e) => { e.preventDefault(); onClick(); }}
    >
      {children}
    </button>
  );
}

export function NotebookDialog({ notebook, open, onOpenChange, onError }: NotebookDialogProps) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [title, setTitle] = useState(notebook.title);
  const [editingTitle, setEditingTitle] = useState(false);
  const [tabs, setTabs] = useState(() => [...notebook.tabs].sort((a, b) => a.position - b.position));
  const [activeTabId, setActiveTabId] = useState(() => [...notebook.tabs].sort((a, b) => a.position - b.position)[0].id);
  const [persistedNotebook, setPersistedNotebook] = useState(notebook);
  const [editingTabId, setEditingTabId] = useState<string | null>(null);
  const [tabTitle, setTabTitle] = useState("");
  const tabsRef = useRef(tabs);
  const activeTabIdRef = useRef(activeTabId);
  const persistedRef = useRef(notebook);
  const changingTabRef = useRef(false);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingRef = useRef<NotebookUpdate | null>(null);
  const savingRef = useRef(false);
  const conflictRef = useRef(false);
  const closeWhenSavedRef = useRef<(() => void) | null>(null);

  const updateNotebook = useMutation({
    mutationFn: (payload: NotebookUpdate) => api.updateNotebook(persistedRef.current, payload),
    onSuccess: (updated) => {
      persistedRef.current = updated;
      setPersistedNotebook(updated);
      queryClient.setQueryData<Notebook[]>(["notebooks"], (prev) =>
        prev?.map((n) => (n.id === updated.id ? updated : n)) ?? [updated],
      );
    },
    onError: (error) => {
      if (error instanceof ApiError && error.status === 409) {
        conflictRef.current = true;
        void queryClient.invalidateQueries({ queryKey: ["notebooks"] });
      }
      onError(error);
    },
  });
  const mutateAsyncRef = useRef(updateNotebook.mutateAsync);
  mutateAsyncRef.current = updateNotebook.mutateAsync;

  const drainSaves = useCallback(async () => {
    if (savingRef.current || conflictRef.current) return;
    if (!pendingRef.current) {
      const close = closeWhenSavedRef.current;
      closeWhenSavedRef.current = null;
      close?.();
      return;
    }
    savingRef.current = true;
    const payload = pendingRef.current;
    pendingRef.current = null;
    try {
      await mutateAsyncRef.current(payload);
    } catch {
      // Keep local edits intact; a later edit can retry non-conflict failures.
      pendingRef.current = Object.assign({}, payload, pendingRef.current);
      savingRef.current = false;
      closeWhenSavedRef.current = null;
      return;
    }
    savingRef.current = false;
    if (!saveTimer.current) void drainSaves();
  }, []);

  const queueSave = useCallback((payload: NotebookUpdate, debounce = false) => {
    pendingRef.current = { ...pendingRef.current, ...payload };
    if (saveTimer.current) clearTimeout(saveTimer.current);
    if (debounce && !closeWhenSavedRef.current) {
      saveTimer.current = setTimeout(() => { saveTimer.current = null; void drainSaves(); }, 800);
    } else {
      saveTimer.current = null;
      void drainSaves();
    }
  }, [drainSaves]);

  const updateTabs = useCallback((next: NotebookTab[]) => {
    tabsRef.current = next;
    setTabs(next);
    queueSave({ tabs: next }, true);
  }, [queueSave]);

  const editor = useEditor({
    extensions: [
      StarterKit,
      Underline,
      TextStyle,
      FontFamily,
      Color,
      Highlight.configure({ multicolor: true }),
      TiptapImage.configure({ inline: false }),
    ],
    content: tabs[0].content || "",
    onUpdate({ editor: ed }) {
      if (changingTabRef.current) return;
      updateTabs(tabsRef.current.map((tab) => tab.id === activeTabIdRef.current ? { ...tab, content: ed.getHTML() } : tab));
    },
  });

  useEffect(() => {
    return () => {
      if (saveTimer.current) {
        clearTimeout(saveTimer.current);
        saveTimer.current = null;
        void drainSaves();
      }
    };
  }, [drainSaves]);

  const handleOpenChange = (nextOpen: boolean) => {
    if (nextOpen) {
      onOpenChange(true);
      return;
    }
    if (saveTimer.current) {
      clearTimeout(saveTimer.current);
      saveTimer.current = null;
    }
    if (!savingRef.current && !pendingRef.current) {
      onOpenChange(false);
      return;
    }
    if (conflictRef.current) return;
    closeWhenSavedRef.current = () => onOpenChange(false);
    void drainSaves();
  };

  const selectTab = (tab: NotebookTab) => {
    activeTabIdRef.current = tab.id;
    setActiveTabId(tab.id);
    if (editor) {
      changingTabRef.current = true;
      try { editor.commands.setContent(tab.content); } finally { changingTabRef.current = false; }
    }
  };

  const handleTabKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>, tab: NotebookTab) => {
    const index = tabs.findIndex((item) => item.id === tab.id);
    let nextIndex: number;
    switch (event.key) {
      case "ArrowRight": nextIndex = (index + 1) % tabs.length; break;
      case "ArrowLeft": nextIndex = (index + tabs.length - 1) % tabs.length; break;
      case "Home": nextIndex = 0; break;
      case "End": nextIndex = tabs.length - 1; break;
      default: return;
    }
    event.preventDefault();
    const next = tabs[nextIndex];
    if (next.id !== activeTabIdRef.current) selectTab(next);
    document.getElementById(`notebook-tab-${next.id}`)?.focus();
  };

  const addTab = () => {
    if (tabsRef.current.length >= 20) return;
    const bytes = new Uint8Array(16);
    if (globalThis.crypto?.getRandomValues) globalThis.crypto.getRandomValues(bytes);
    else bytes.forEach((_, index) => { bytes[index] = Math.floor(Math.random() * 256); });
    bytes[6] = (bytes[6] & 15) | 64;
    bytes[8] = (bytes[8] & 63) | 128;
    const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
    const id = globalThis.crypto?.randomUUID?.() ?? `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
    const tab = { id, title: t("notebookTabDefault", { count: tabsRef.current.length + 1 }), content: "", position: tabsRef.current.length };
    updateTabs([...tabsRef.current, tab]);
    selectTab(tab);
  };

  const deleteTab = (id: string) => {
    const current = tabsRef.current;
    if (current.length <= 1) return;
    const index = current.findIndex((tab) => tab.id === id);
    if (index < 0) return;
    const next = current.filter((tab) => tab.id !== id).map((tab, position) => ({ ...tab, position }));
    updateTabs(next);
    if (activeTabIdRef.current === id) selectTab(next[Math.min(index, next.length - 1)]);
  };

  const saveTabTitle = () => {
    const trimmed = tabTitle.trim();
    if (editingTabId && trimmed) {
      updateTabs(tabsRef.current.map((tab) => tab.id === editingTabId ? { ...tab, title: trimmed } : tab));
    }
    setEditingTabId(null);
  };

  const handlePaste = useCallback(
    (event: React.ClipboardEvent) => {
      const items = Array.from(event.clipboardData.items);
      const imageItem = items.find((item) => item.type.startsWith("image/"));
      if (!imageItem || !editor) return;
      event.preventDefault();
      const file = imageItem.getAsFile();
      if (!file) return;
      const reader = new FileReader();
      reader.onload = (e) => {
        const src = e.target?.result as string;
        editor.chain().focus().setImage({ src }).run();
      };
      reader.readAsDataURL(file);
    },
    [editor],
  );

  const saveTitle = () => {
    const trimmed = title.trim();
    if (trimmed && trimmed !== persistedRef.current.title) {
      queueSave({ title: trimmed });
    }
    setEditingTitle(false);
  };

  if (!editor) return null;

  return (
    <RadixDialog.Root open={open} onOpenChange={handleOpenChange}>
      <RadixDialog.Portal>
        <RadixDialog.Overlay className="dialog-overlay" />
        <RadixDialog.Content className="dialog-content dialog-content--wide dialog-content--notebook">
          <div className="dialog-heading">
            {editingTitle ? (
              <div className="notebook-title-edit">
                <RadixDialog.Title asChild>
                  <input
                    autoFocus
                    value={title}
                    maxLength={200}
                    className="notebook-title-input"
                    onChange={(e) => setTitle(e.target.value)}
                    onBlur={saveTitle}
                    onKeyDown={(e) => { if (e.key === "Enter") saveTitle(); if (e.key === "Escape") { setTitle(persistedNotebook.title); setEditingTitle(false); } }}
                  />
                </RadixDialog.Title>
                <button type="button" className="icon-button icon-button--small" onClick={saveTitle} aria-label={t("save")}>
                  <Check aria-hidden="true" />
                </button>
              </div>
            ) : (
              <div className="notebook-title-row">
                <RadixDialog.Title asChild>
                  <h2>{persistedNotebook.title}</h2>
                </RadixDialog.Title>
                <button type="button" className="icon-button icon-button--small" onClick={() => setEditingTitle(true)} aria-label={t("edit")}>
                  <PencilSimple aria-hidden="true" />
                </button>
              </div>
            )}
            <RadixDialog.Close className="icon-button" aria-label={t("close")}>
              <X aria-hidden="true" />
            </RadixDialog.Close>
          </div>

          <div className="notebook-pages-bar">
            <div className="notebook-pages" role="tablist" aria-label={t("notebookTabs")}>
              {tabs.map((tab) => (
                <div className="notebook-page-item" role="presentation" key={tab.id}>
                  <button type="button" role="tab" id={`notebook-tab-${tab.id}`}
                    aria-controls={tab.id === activeTabId ? `notebook-tabpanel-${tab.id}` : undefined} aria-selected={tab.id === activeTabId}
                    tabIndex={tab.id === activeTabId ? 0 : -1}
                    className={`notebook-page${tab.id === activeTabId ? " is-active" : ""}`}
                    onClick={() => selectTab(tab)} onKeyDown={(event) => handleTabKeyDown(event, tab)}>{tab.title}</button>
                  {editingTabId === tab.id && (
                    <input autoFocus className="notebook-page-input" aria-label={t("renameNotebookTab")}
                      value={tabTitle} maxLength={100} onChange={(e) => setTabTitle(e.target.value)}
                      onBlur={saveTabTitle} onKeyDown={(e) => {
                        if (e.key === "Enter") saveTabTitle();
                        if (e.key === "Escape") setEditingTabId(null);
                      }} />
                  )}
                  <button type="button" className="notebook-page-action" aria-label={`${t("renameNotebookTab")} ${tab.title}`}
                    onClick={() => { setTabTitle(tab.title); setEditingTabId(tab.id); }}><PencilSimple aria-hidden="true" /></button>
                  {tabs.length > 1 && <button type="button" className="notebook-page-action" aria-label={`${t("deleteNotebookTab")} ${tab.title}`}
                    onClick={() => deleteTab(tab.id)}><Trash aria-hidden="true" /></button>}
                </div>
              ))}
            </div>
            <button type="button" className="notebook-page-add" aria-label={t("addNotebookTab")}
              title={t("addNotebookTab")} disabled={tabs.length >= 20} onClick={addTab}><Plus aria-hidden="true" /></button>
          </div>

          <div className="notebook-toolbar">
            <MenuButton active={editor.isActive("bold")} title={t("bold")} onClick={() => editor.chain().focus().toggleBold().run()}>
              <TextB weight="bold" />
            </MenuButton>
            <MenuButton active={editor.isActive("italic")} title={t("italic")} onClick={() => editor.chain().focus().toggleItalic().run()}>
              <TextItalic />
            </MenuButton>
            <MenuButton active={editor.isActive("underline")} title={t("underline")} onClick={() => editor.chain().focus().toggleUnderline().run()}>
              <TextUnderline />
            </MenuButton>
            <MenuButton active={editor.isActive("strike")} title={t("strike")} onClick={() => editor.chain().focus().toggleStrike().run()}>
              <TextStrikethrough />
            </MenuButton>
            <div className="notebook-toolbar-sep" />
            <MenuButton active={editor.isActive("heading", { level: 1 })} title="H1" onClick={() => editor.chain().focus().toggleHeading({ level: 1 }).run()}>
              <span>H1</span>
            </MenuButton>
            <MenuButton active={editor.isActive("heading", { level: 2 })} title="H2" onClick={() => editor.chain().focus().toggleHeading({ level: 2 }).run()}>
              <span>H2</span>
            </MenuButton>
            <MenuButton active={editor.isActive("heading", { level: 3 })} title="H3" onClick={() => editor.chain().focus().toggleHeading({ level: 3 }).run()}>
              <span>H3</span>
            </MenuButton>
            <div className="notebook-toolbar-sep" />
            <MenuButton active={editor.isActive("bulletList")} title={t("bulletList")} onClick={() => editor.chain().focus().toggleBulletList().run()}>
              <span className="notebook-icon-text">•–</span>
            </MenuButton>
            <MenuButton active={editor.isActive("orderedList")} title={t("orderedList")} onClick={() => editor.chain().focus().toggleOrderedList().run()}>
              <span className="notebook-icon-text">1.</span>
            </MenuButton>
            <MenuButton active={editor.isActive("blockquote")} title={t("blockquote")} onClick={() => editor.chain().focus().toggleBlockquote().run()}>
              <span className="notebook-icon-text">"</span>
            </MenuButton>
            <div className="notebook-toolbar-sep" />
            <select
              className="notebook-font-select"
              title={t("fontFamily")}
              value={editor.getAttributes("textStyle").fontFamily ?? ""}
              onChange={(e) => {
                if (e.target.value) {
                  editor.chain().focus().setFontFamily(e.target.value).run();
                } else {
                  editor.chain().focus().unsetFontFamily().run();
                }
              }}
            >
              <option value="">{t("defaultFont")}</option>
              <option value="Georgia, serif">Georgia</option>
              <option value="'Times New Roman', serif">Times New Roman</option>
              <option value="Arial, sans-serif">Arial</option>
              <option value="'Courier New', monospace">Courier New</option>
              <option value="'Snell Roundhand', cursive">Script</option>
            </select>
            <div className="notebook-toolbar-sep" />
            <label className="notebook-color-label" title={t("textColor")}>
              <span className="sr-only">{t("textColor")}</span>
              <input
                type="color"
                className="notebook-color-input"
                value={editor.getAttributes("textStyle").color ?? "#33382d"}
                onChange={(e) => editor.chain().focus().setColor(e.target.value).run()}
              />
            </label>
            <div className="notebook-toolbar-sep" />
            <MenuButton title={t("insertImage")} onClick={() => {
              const url = window.prompt(t("imageUrl") ?? "Image URL");
              if (url) editor.chain().focus().setImage({ src: url }).run();
            }}>
              <Image />
            </MenuButton>
          </div>

          <div className="notebook-editor-wrap" role="tabpanel" id={`notebook-tabpanel-${activeTabId}`}
            aria-labelledby={`notebook-tab-${activeTabId}`} tabIndex={0} onPaste={handlePaste}>
            <EditorContent editor={editor} className="notebook-editor" />
          </div>
        </RadixDialog.Content>
      </RadixDialog.Portal>
    </RadixDialog.Root>
  );
}
