import { createFileRoute, useRouter } from '@tanstack/react-router';
import { useSuspenseQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useEffect, useState } from 'react';
import { orpcUtils, orpcClient } from '@/rpc/react';
import { signOut, useSession } from '@/common/auth-client';
import { Sidebar } from '@/components/board/Sidebar';
import { GroupSection } from '@/components/board/GroupSection';
import { BulkActionBar } from '@/components/board/BulkActionBar';
import { AutomationsPanel } from '@/components/board/AutomationsPanel';
import { useSelectionStore } from '@/store/selection';
import type { boardTable, groupTable, taskTable, subitemTable, columnTable, automationTable } from '@/database/schema';

type BoardData = {
  board: typeof boardTable.$inferSelect;
  groups: Array<typeof groupTable.$inferSelect>;
  tasks: Array<typeof taskTable.$inferSelect>;
  subitems: Array<typeof subitemTable.$inferSelect>;
  columns: Array<typeof columnTable.$inferSelect>;
  automations: Array<typeof automationTable.$inferSelect>;
};

export const Route = createFileRoute('/_authenticated/app/board/$boardId')({
  loader: async ({ context, params }) => {
    // prefetchQuery silently ignores auth failures during SSR; client re-fetches on hydration
    await Promise.allSettled([
      context.queryClient.prefetchQuery(orpcUtils.workspace.getWorkspace.queryOptions({ input: {} })),
      context.queryClient.prefetchQuery(orpcUtils.workspace.listWorkspaces.queryOptions({ input: {} })),
      context.queryClient.prefetchQuery(orpcUtils.board.listBoards.queryOptions({ input: {} })),
      context.queryClient.prefetchQuery(
        orpcUtils.board.getBoardData.queryOptions({ input: { boardId: params.boardId } }),
      ),
    ]);
  },
  component: BoardPage,
});

const GROUP_COLORS = ['#4263eb', '#37b24d', '#f76707', '#e03131', '#ae3ec9', '#1098ad'];

function BoardPage() {
  const { boardId } = Route.useParams();
  const { data } = useSuspenseQuery(orpcUtils.board.getBoardData.queryOptions({ input: { boardId } }));
  const { data: boards } = useSuspenseQuery(orpcUtils.board.listBoards.queryOptions({ input: {} }));
  const { data: workspace } = useSuspenseQuery(orpcUtils.workspace.getWorkspace.queryOptions({ input: {} }));
  const { data: workspaces } = useSuspenseQuery(orpcUtils.workspace.listWorkspaces.queryOptions({ input: {} }));
  const session = useSession();
  const router = useRouter();
  const qc = useQueryClient();
  const clearSelection = useSelectionStore(s => s.clearSelection);
  const deselectItems = useSelectionStore(s => s.deselectItems);
  const [showAutomations, setShowAutomations] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const searchInputRef = useRef<HTMLInputElement>(null);
  // Snapshot of task→groupId from the previous data render, for SSE-triggered move detection
  const prevTaskGroupsRef = useRef<Map<string, string>>(new Map());

  // Clear selection and reset snapshot when switching boards
  useEffect(() => {
    clearSelection();
    prevTaskGroupsRef.current = new Map();
  }, [boardId]);

  // Deselect tasks/subitems moved to a different group by an automation
  // (covers SSE-triggered moves from other users; local moves are handled in handleFieldChange)
  useEffect(() => {
    const { selectedTaskIds: taskSel, selectedSubitemIds: subSel } = useSelectionStore.getState();

    const currGroups = new Map(data.tasks.map(t => [t.id, t.groupId]));
    const prevGroups = prevTaskGroupsRef.current;
    prevTaskGroupsRef.current = currGroups;

    if (taskSel.size === 0 && subSel.size === 0) return;

    // Set of tasks that moved or left the board
    const movedTaskIds = new Set<string>();
    for (const [id, pg] of prevGroups) {
      const cg = currGroups.get(id);
      if (cg === undefined || cg !== pg) movedTaskIds.add(id);
    }
    // Also catch selected tasks that left the board (not in prevGroups)
    for (const id of taskSel) {
      if (!currGroups.has(id)) movedTaskIds.add(id);
    }

    if (movedTaskIds.size === 0) return;

    const toDeselectTasks = [...taskSel].filter(id => movedTaskIds.has(id));
    const toDeselectSubs = [...subSel].filter(id => {
      const sub = data.subitems.find(s => s.id === id);
      return !sub || movedTaskIds.has(sub.taskId);
    });

    if (toDeselectTasks.length || toDeselectSubs.length) {
      deselectItems(toDeselectTasks, toDeselectSubs);
    }
  }, [data]);

  // Ctrl+F / Cmd+F opens the board find bar; Escape closes it
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if ((e.ctrlKey || e.metaKey) && e.key === 'f') {
        e.preventDefault();
        setSearchOpen(true);
        setTimeout(() => { searchInputRef.current?.focus(); searchInputRef.current?.select(); }, 0);
      }
      if (e.key === 'Escape' && document.activeElement === searchInputRef.current) {
        setSearchQuery('');
        setSearchOpen(false);
        searchInputRef.current?.blur();
      }
    }
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, []);

  // On load (and board switch), check whether any tasks already satisfy an
  // automation's trigger condition and fire pending actions (e.g. create missing
  // subitems, copy items that were added while the app was closed).
  // Also re-scan every 60 seconds so date-based automations fire when the date
  // changes at midnight without requiring a page reload.
  useEffect(() => {
    orpcClient.task.checkBoardAutomations({ boardId }).catch(() => {});
    const interval = setInterval(() => {
      orpcClient.task.checkBoardAutomations({ boardId }).catch(() => {});
    }, 60_000);
    return () => clearInterval(interval);
  }, [boardId]);

  // Real-time sync via SSE
  useEffect(() => {
    let es: EventSource | null = null;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    let retryDelay = 1_000;

    function connect() {
      es = new EventSource(`/api/board-events/${boardId}`);
      es.onopen = () => { retryDelay = 1_000; };
      es.addEventListener('update', () => {
        qc.invalidateQueries(orpcUtils.board.getBoardData.queryOptions({ input: { boardId } }));
      });
      es.onerror = () => {
        es?.close();
        retryTimer = setTimeout(() => {
          retryDelay = Math.min(retryDelay * 2, 30_000);
          connect();
        }, retryDelay);
      };
    }

    connect();
    return () => {
      es?.close();
      if (retryTimer) clearTimeout(retryTimer);
    };
  }, [boardId]);

  async function handleSignOut() {
    await signOut();
    await router.navigate({ to: '/login' });
  }

  async function handleAddGroup() {
    const color = GROUP_COLORS[data.groups.length % GROUP_COLORS.length];
    await orpcClient.board.createGroup({ boardId, title: 'New Group', color });
    qc.invalidateQueries(orpcUtils.board.getBoardData.queryOptions({ input: { boardId } }));
  }

  async function handleUpdateBoardName(name: string) {
    if (name === data.board.name) return;
    await orpcClient.board.updateBoard({ boardId, name });
    qc.invalidateQueries(orpcUtils.board.getBoardData.queryOptions({ input: { boardId } }));
    qc.invalidateQueries(orpcUtils.board.listBoards.queryOptions({ input: {} }));
  }

  return (
    <div className="flex h-screen bg-app-bg overflow-hidden">
      <Sidebar
        boards={boards ?? []}
        workspaces={workspaces ?? []}
        activeWorkspaceId={workspace?.id ?? ''}
        workspaceName={workspace?.name ?? ''}
        inviteToken={workspace?.inviteToken ?? ''}
        userName={session.data?.user.name ?? ''}
        onSignOut={handleSignOut}
        mobileOpen={mobileNavOpen}
        onMobileClose={() => setMobileNavOpen(false)}
      />
      <div className="flex-1 flex flex-col min-w-0">
        {/* Board header */}
        <div className="border-b border-app-ln px-4 md:px-6 py-3 md:py-4 bg-app-bg flex items-center gap-2 md:gap-3 flex-shrink-0">
          <button
            className="md:hidden p-1.5 rounded-lg text-app-t3 hover:text-app-t2 hover:bg-app-ln-s flex-shrink-0"
            onClick={() => setMobileNavOpen(true)}
            aria-label="Open navigation"
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <line x1="3" y1="6" x2="21" y2="6"/><line x1="3" y1="12" x2="21" y2="12"/><line x1="3" y1="18" x2="21" y2="18"/>
            </svg>
          </button>
          <BoardNameInput key={boardId} value={data.board.name} onSave={handleUpdateBoardName} />
          <button
            onClick={() => setShowAutomations(true)}
            className="ml-auto flex items-center gap-1.5 text-[13px] text-app-t3 hover:text-app-t1 px-2.5 py-1.5 rounded-lg hover:bg-app-ln-s"
          >
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>
            <span className="hidden sm:inline">Automations</span>
            {data.automations.length > 0 && (
              <span className="bg-app-ac text-app-ac-tx text-[10px] font-bold px-1.5 py-0.5 rounded-full leading-none">
                {data.automations.length}
              </span>
            )}
          </button>
        </div>

        {/* Find bar — floating, themed to match site popovers */}
        {searchOpen && <BoardFindBar
          inputRef={searchInputRef}
          query={searchQuery}
          matchCount={searchQuery ? data.tasks.filter(t => (t.name ?? '').toLowerCase().includes(searchQuery.toLowerCase())).length : 0}
          onChange={setSearchQuery}
          onClose={() => { setSearchQuery(''); setSearchOpen(false); searchInputRef.current?.blur(); }}
        />}

        {/* Groups */}
        <div className="flex-1 overflow-auto p-3 md:p-6 space-y-4">
          <GroupList data={data} boardId={boardId} searchQuery={searchQuery} />
          <button
            onClick={handleAddGroup}
            className="flex items-center gap-2 text-[13px] text-app-t3 hover:text-app-t2 py-1.5 px-2.5 rounded-lg hover:bg-app-ln-s"
          >
            <span className="text-base leading-none font-light">+</span>
            Add group
          </button>
        </div>
      </div>
      <BulkActionBar boardId={boardId} groups={data.groups} boards={boards ?? []} />
      {showAutomations && (
        <AutomationsPanel
          boardId={boardId}
          automations={data.automations}
          columns={data.columns}
          groups={data.groups}
          allBoards={boards ?? []}
          onClose={() => setShowAutomations(false)}
        />
      )}
    </div>
  );
}

// ── GroupList — group-level drag-to-reorder ───────────────────────────────────

function GroupList({ data, boardId, searchQuery = '' }: { data: BoardData; boardId: string; searchQuery?: string }) {
  const qc = useQueryClient();
  const [localGroups, setLocalGroups] = useState(data.groups);
  const [dragIdx, setDragIdx] = useState<number | null>(null);
  const [dragOver, setDragOver] = useState<number | null>(null);

  useEffect(() => setLocalGroups(data.groups), [data.groups]);

  const taskColumns = data.columns.filter(c => c.scope === 'task');
  const subitemColumns = data.columns.filter(c => c.scope === 'subitem');

  function handleDragStart(e: React.DragEvent, i: number) {
    setDragIdx(i);
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', 'group');
  }

  function handleDragOver(e: React.DragEvent, i: number) {
    if (dragIdx === null) return;
    e.preventDefault();
    setDragOver(i);
  }

  async function handleDrop(e: React.DragEvent, toIdx: number) {
    e.preventDefault();
    const fromIdx = dragIdx;
    setDragIdx(null);
    setDragOver(null);
    if (fromIdx === null || fromIdx === toIdx) return;
    const next = [...localGroups];
    const [moved] = next.splice(fromIdx, 1);
    next.splice(toIdx, 0, moved!);
    setLocalGroups(next);
    await orpcClient.board.reorderGroups({ groupIds: next.map(g => g.id) });
    qc.invalidateQueries(orpcUtils.board.getBoardData.queryOptions({ input: { boardId } }));
  }

  function handleDragEnd() { setDragIdx(null); setDragOver(null); }

  return (
    <>
      {localGroups.map((group, i) => {
        const groupTasks = data.tasks.filter(t => t.groupId === group.id);
        const taskIds = new Set(groupTasks.map(t => t.id));
        return (
          <div
            key={group.id}
            onDragOver={e => handleDragOver(e, i)}
            onDragLeave={() => setDragOver(null)}
            onDrop={e => handleDrop(e, i)}
            onDragEnd={handleDragEnd}
            className={dragOver === i && dragIdx !== i ? 'ring-2 ring-app-ac rounded-xl' : undefined}
          >
            <GroupSection
              group={group}
              tasks={groupTasks}
              subitems={data.subitems.filter(s => taskIds.has(s.taskId))}
              columns={taskColumns}
              subitemColumns={subitemColumns}
              boardId={boardId}
              allBoardTasks={data.tasks}
              isDragging={dragIdx === i}
              onGroupDragStart={e => handleDragStart(e, i)}
              searchQuery={searchQuery}
            />
          </div>
        );
      })}
    </>
  );
}

// ── BoardFindBar ──────────────────────────────────────────────────────────────

function BoardFindBar({ inputRef, query, matchCount, onChange, onClose }: {
  inputRef: React.RefObject<HTMLInputElement | null>;
  query: string;
  matchCount: number;
  onChange: (q: string) => void;
  onClose: () => void;
}) {
  const hasQuery = query.length > 0;
  return (
    <div className="fixed z-50 top-14 right-5 flex items-center gap-0 bg-app-s2 border border-app-ln rounded-xl shadow-xl overflow-hidden"
      style={{ minWidth: 280 }}
    >
      {/* Search icon accent bar */}
      <div className="flex items-center justify-center w-9 h-9 flex-shrink-0 text-app-t3">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
          <circle cx="11" cy="11" r="7.5"/><line x1="21" y1="21" x2="16.3" y2="16.3"/>
        </svg>
      </div>

      {/* Input */}
      <input
        ref={inputRef}
        type="text"
        value={query}
        onChange={e => onChange(e.target.value)}
        placeholder="Find tasks…"
        spellCheck={false}
        autoComplete="off"
        className="flex-1 bg-transparent text-sm text-app-t1 outline-none py-2 pr-1 placeholder-app-t3/50"
      />

      {/* Match count chip */}
      {hasQuery && (
        <span className={`text-[11px] font-medium px-1.5 py-0.5 rounded-md mr-1.5 tabular-nums flex-shrink-0
          ${matchCount > 0 ? 'bg-app-ac/15 text-app-ac' : 'bg-app-dg/10 text-app-dg'}`}
        >
          {matchCount > 0 ? `${matchCount} match${matchCount !== 1 ? 'es' : ''}` : 'no matches'}
        </span>
      )}

      {/* Divider */}
      <div className="w-px h-5 bg-app-ln flex-shrink-0" />

      {/* Close */}
      <button
        onClick={onClose}
        className="w-9 h-9 flex items-center justify-center text-app-t3 hover:text-app-t1 hover:bg-app-s3 transition-colors flex-shrink-0"
        aria-label="Close find bar (Esc)"
        title="Close (Esc)"
      >
        <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
          <line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>
        </svg>
      </button>
    </div>
  );
}

function BoardNameInput({ value, onSave }: { value: string; onSave: (v: string) => void }) {
  const inputRef = useRef<HTMLInputElement>(null);
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  function handleChange(e: React.ChangeEvent<HTMLInputElement>) {
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    saveTimerRef.current = setTimeout(() => onSave(e.target.value), 500);
  }

  function handleBlur(e: React.FocusEvent<HTMLInputElement>) {
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    if (e.target.value.trim()) onSave(e.target.value.trim());
    else if (inputRef.current) inputRef.current.value = value; // revert if empty
  }

  return (
    <input
      ref={inputRef}
      defaultValue={value}
      onChange={handleChange}
      onBlur={handleBlur}
      onKeyDown={e => {
        if (e.key === 'Enter') e.currentTarget.blur();
        if (e.key === 'Escape') {
          if (inputRef.current) inputRef.current.value = value;
          e.currentTarget.blur();
        }
      }}
      className="text-xl font-semibold bg-transparent outline-none min-w-0 flex-1 max-w-lg text-app-t1 placeholder:text-app-t3"
      aria-label="Board name"
    />
  );
}
