import { useState, useRef, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { useQuery } from '@tanstack/react-query';
import { orpcUtils, orpcClient } from '@/rpc/react';
import { getColor } from './colors';
import type { columnTable } from '@/database/schema';

type Column = typeof columnTable.$inferSelect;

// ── Portal popover helper ─────────────────────────────────────────────────────

interface CellPopoverProps {
  anchorRect: DOMRect;
  onClose: () => void;
  children: React.ReactNode;
  width?: number;
}

function CellPopover({ anchorRect, onClose, children, width = 200 }: CellPopoverProps) {
  const left = Math.min(anchorRect.left, window.innerWidth - width - 8);
  const top = anchorRect.bottom + 4;
  return createPortal(
    <>
      <div className="fixed inset-0 z-[100]" onMouseDown={onClose} />
      <div
        className="fixed z-[101] bg-app-s2 border border-app-ln rounded-lg shadow-xl"
        style={{ top, left, width }}
      >
        {children}
      </div>
    </>,
    document.body,
  );
}

// ── CellRenderer ─────────────────────────────────────────────────────────────

interface CellProps {
  col: Column;
  value: string;
  onChange: (value: string) => void;
  /** All columns on this board — required for formula cells to resolve references. */
  allColumns?: Column[];
  /** All field values for the current row — required for formula cells. */
  rowFields?: Record<string, string>;
  /** Location cells only: called when user wants to set the address as the task title. */
  onSetTaskName?: (name: string) => void;
}

export function CellRenderer({ col, value, onChange, allColumns, rowFields, onSetTaskName }: CellProps) {
  switch (col.type) {
    case 'notes':    return <NotesCell value={value} onChange={onChange} />;
    case 'dropdown': return <DropdownCell value={value} options={col.options ?? []} onChange={onChange} />;
    case 'date':     return <DateCell value={value} onChange={onChange} />;
    case 'status':   return <StatusCell value={value} statusOptions={col.statusOptions ?? []} onChange={onChange} />;
    case 'link':     return <LinkCell col={col} value={value} onChange={onChange} />;
    case 'formula':  return <FormulaCell col={col} allColumns={allColumns ?? []} rowFields={rowFields ?? {}} />;
    case 'location': return <LocationCell value={value} onChange={onChange} onSetTaskName={onSetTaskName} />;
    default:         return null;
  }
}

// ── NotesCell ─────────────────────────────────────────────────────────────────

function NotesCell({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const [anchorRect, setAnchorRect] = useState<DOMRect | null>(null);
  const [draft, setDraft] = useState(value);
  const triggerRef = useRef<HTMLDivElement>(null);

  function open() {
    setDraft(value);
    setAnchorRect(triggerRef.current?.getBoundingClientRect() ?? null);
  }

  function close() {
    setAnchorRect(null);
    if (draft !== value) onChange(draft);
  }

  return (
    <div className="w-full h-full">
      <div
        ref={triggerRef}
        onClick={open}
        className="px-2 py-1.5 text-xs text-app-t2 truncate cursor-pointer hover:bg-app-s3/50 rounded min-h-[30px]"
      >
        {value || <span className="text-app-t3/50">Note…</span>}
      </div>
      {anchorRect && (
        <CellPopover anchorRect={anchorRect} onClose={close} width={256}>
          <div className="p-2">
            <textarea
              value={draft}
              onChange={e => setDraft(e.target.value)}
              onKeyDown={e => { if (e.key === 'Escape') close(); }}
              autoFocus
              rows={4}
              className="w-full bg-transparent text-sm text-app-t1 outline-none resize-none placeholder-app-t3/50"
              placeholder="Add a note…"
            />
          </div>
        </CellPopover>
      )}
    </div>
  );
}

// ── DropdownCell ──────────────────────────────────────────────────────────────

type DropdownOption = { label: string; colorKey?: string };

function DropdownCell({
  value,
  options,
  onChange,
}: {
  value: string;
  options: DropdownOption[];
  onChange: (v: string) => void;
}) {
  const [anchorRect, setAnchorRect] = useState<DOMRect | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const selected = options.find(o => o.label === value);

  return (
    <div className="w-full h-full">
      <button
        ref={triggerRef}
        onClick={() => setAnchorRect(triggerRef.current?.getBoundingClientRect() ?? null)}
        className="w-full h-full min-h-[30px] flex items-center justify-center px-1 py-0.5"
      >
        {selected ? (
          <span
            className="text-xs font-medium px-2 py-0.5 rounded w-full text-center text-white"
            style={{ backgroundColor: getColor(selected.colorKey) }}
          >
            {selected.label}
          </span>
        ) : (
          <span className="text-app-t3/40 text-xs">—</span>
        )}
      </button>
      {anchorRect && (
        <CellPopover anchorRect={anchorRect} onClose={() => setAnchorRect(null)} width={160}>
          <div className="py-1">
            {value && (
              <button
                onClick={() => { onChange(''); setAnchorRect(null); }}
                className="w-full text-left px-3 py-1.5 text-xs text-app-t3 hover:bg-app-s3 hover:text-app-t2"
              >
                Clear
              </button>
            )}
            {options.length === 0 && (
              <p className="px-3 py-2 text-xs text-app-t3/50">No options yet</p>
            )}
            {options.map(opt => (
              <button
                key={opt.label}
                onClick={() => { onChange(opt.label); setAnchorRect(null); }}
                className="w-full text-left px-3 py-1.5 text-xs hover:bg-app-s3 flex items-center gap-2"
              >
                <span
                  className="w-2 h-2 rounded-full flex-shrink-0"
                  style={{ backgroundColor: getColor(opt.colorKey) }}
                />
                <span className="text-app-t1">{opt.label}</span>
              </button>
            ))}
          </div>
        </CellPopover>
      )}
    </div>
  );
}

// ── Date picker helpers ───────────────────────────────────────────────────────

function localDateISO(d = new Date()): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
function todayISO() { return localDateISO(); }
function offsetISO(days: number) {
  const d = new Date(); d.setDate(d.getDate() + days);
  return localDateISO(d);
}

function parseTypedDate(text: string): string | null {
  const t = text.trim().toLowerCase();
  if (!t) return null;
  if (/^@?today$/.test(t) || t === '@tod') return todayISO();
  if (/^@?yesterday$/.test(t) || t === '@yes' || t === '@yest') return offsetISO(-1);
  if (/^@?tomorrow$/.test(t) || t === '@tom') return offsetISO(1);

  // ISO: YYYY-MM-DD
  if (/^\d{4}-\d{2}-\d{2}$/.test(text.trim())) {
    const d = new Date(text.trim() + 'T12:00:00');
    return isNaN(d.getTime()) ? null : text.trim();
  }

  // MM/DD, MM-DD, MM/DD/YY, MM/DD/YYYY
  const slashMatch = text.trim().match(/^(\d{1,2})[\/\-](\d{1,2})(?:[\/\-](\d{2,4}))?$/);
  if (slashMatch) {
    const mo = parseInt(slashMatch[1]!) - 1;
    const dy = parseInt(slashMatch[2]!);
    const rawY = slashMatch[3];
    const yr = rawY ? (rawY.length === 2 ? 2000 + parseInt(rawY) : parseInt(rawY)) : new Date().getFullYear();
    return isNaN(new Date(yr, mo, dy).getTime()) ? null : localDateISO(new Date(yr, mo, dy));
  }

  // "Dec 25", "25 December", "December 25 2024", etc.
  const MONTHS: Record<string, number> = {
    jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5,
    jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11,
    january: 0, february: 1, march: 2, april: 3, june: 5,
    july: 6, august: 7, september: 8, october: 9, november: 10, december: 11,
  };
  const parts = t.split(/[\s,]+/).filter(Boolean);
  let mo: number | null = null, dy: number | null = null, yr = new Date().getFullYear();
  for (const p of parts) {
    if (MONTHS[p] !== undefined) mo = MONTHS[p]!;
    else if (/^\d{4}$/.test(p)) yr = parseInt(p);
    else if (/^\d{1,2}$/.test(p)) { const n = parseInt(p); if (n >= 1 && n <= 31) dy = n; }
  }
  if (mo !== null && dy !== null) {
    return isNaN(new Date(yr, mo, dy).getTime()) ? null : localDateISO(new Date(yr, mo, dy));
  }
  return null;
}

function isoToDisplay(iso: string): string {
  if (!iso) return '';
  const d = new Date(iso.includes('T') ? iso : iso + 'T12:00:00');
  if (isNaN(d.getTime())) return '';
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

// ── DateCell ──────────────────────────────────────────────────────────────────

function DateCell({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const triggerRef = useRef<HTMLDivElement>(null);
  const [anchorRect, setAnchorRect] = useState<DOMRect | null>(null);

  function formatDisplay(iso: string) {
    if (!iso) return null;
    const d = new Date(iso.includes('T') ? iso : iso + 'T12:00:00');
    if (isNaN(d.getTime())) return iso;
    const dateStr = d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
    if (iso.includes('T') && iso.slice(11, 16)) {
      return `${dateStr} · ${d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}`;
    }
    return dateStr;
  }

  return (
    <>
      <div
        ref={triggerRef}
        onClick={() => setAnchorRect(triggerRef.current?.getBoundingClientRect() ?? null)}
        className="px-2 py-1.5 text-xs cursor-pointer hover:bg-app-s3/50 rounded min-h-[30px] flex items-center text-app-t2"
      >
        {formatDisplay(value) ?? <span className="text-app-t3/40">—</span>}
      </div>
      {anchorRect && (
        <DatePickerPopup
          anchorRect={anchorRect}
          value={value}
          onChange={onChange}
          onClose={() => setAnchorRect(null)}
        />
      )}
    </>
  );
}

function DatePickerPopup({ anchorRect, value, onChange, onClose }: {
  anchorRect: DOMRect;
  value: string;
  onChange: (v: string) => void;
  onClose: () => void;
}) {
  // Parse existing value: use Date object so UTC 'Z' strings are correctly
  // converted to the viewer's local time (e.g. "T14:00Z" → 15:00 in UTC+1).
  const initParsed = (() => {
    if (!value || !value.includes('T')) return { date: value ?? '', h24: 9, min: 0 };
    const d = new Date(value);
    if (isNaN(d.getTime())) return { date: value.slice(0, 10), h24: 9, min: 0 };
    return { date: localDateISO(d), h24: d.getHours(), min: Math.round(d.getMinutes() / 5) * 5 };
  })();
  const initDate = initParsed.date;

  const [selDate, setSelDate] = useState(initDate);
  const [hasTime, setHasTime] = useState(value.includes('T'));
  const [calMonth, setCalMonth] = useState(() =>
    initDate ? new Date(initDate + 'T12:00:00') : new Date(),
  );
  const [hour24, setHour24] = useState(initParsed.h24);
  const [minute, setMinute] = useState(initParsed.min);
  const [ampm, setAmpm] = useState<'AM' | 'PM'>(() => initParsed.h24 >= 12 ? 'PM' : 'AM');
  const [clockMode, setClockMode] = useState<'hour' | 'minute'>('hour');
  const [text, setText] = useState(() => isoToDisplay(initDate));

  function buildValue(date: string, withTime: boolean, h24: number, min: number): string {
    if (!date) return '';
    if (!withTime) return date;
    // Build a local Date from the picked components and store as UTC ISO with 'Z',
    // so the same point in time displays correctly in any timezone.
    const [y, mo, d] = date.split('-').map(Number);
    return new Date(y, mo - 1, d, h24, min, 0).toISOString().slice(0, 16) + 'Z';
  }

  function selectDate(iso: string) {
    setSelDate(iso);
    setCalMonth(new Date(iso + 'T12:00:00'));
    setText(isoToDisplay(iso));
  }

  function handleTextChange(t: string) {
    setText(t);
    const tl = t.trim().toLowerCase();
    if (tl === '@today' || tl === '@tod' || tl === 'today') { selectDate(todayISO()); return; }
    if (tl === '@yesterday' || tl === '@yest' || tl === '@yes' || tl === 'yesterday') { selectDate(offsetISO(-1)); return; }
    if (tl === '@tomorrow' || tl === '@tom' || tl === 'tomorrow') { selectDate(offsetISO(1)); return; }
    const parsed = parseTypedDate(t);
    if (parsed) selectDate(parsed);
  }

  function handleHourSelect(h24: number) {
    setHour24(h24);
    setAmpm(h24 >= 12 ? 'PM' : 'AM');
    setClockMode('minute');
  }

  function handleMinuteSelect(m: number) {
    setMinute(m);
  }

  function handleAmpmChange(ap: 'AM' | 'PM') {
    setAmpm(ap);
    const h12 = hour24 % 12;
    const newH = ap === 'PM' ? (h12 === 0 ? 12 : h12 + 12) : (h12 === 0 ? 0 : h12);
    setHour24(newH);
  }

  function toggleTime() {
    const next = !hasTime;
    setHasTime(next);
    if (next) setClockMode('hour');
  }

  const popupWidth = hasTime ? 416 : 236;
  const left = Math.min(anchorRect.left, window.innerWidth - popupWidth - 8);
  const top = Math.min(anchorRect.bottom + 4, window.innerHeight - 460);

  return createPortal(
    <>
      <div className="fixed inset-0 z-[100]" onMouseDown={onClose} />
      <div
        className="fixed z-[101] bg-app-s2 border border-app-ln rounded-xl shadow-xl overflow-hidden"
        style={{ top, left, width: popupWidth }}
        onMouseDown={e => e.stopPropagation()}
      >
        {/* Text input */}
        <div className="p-2 pb-1">
          <input
            type="text"
            value={text}
            onChange={e => handleTextChange(e.target.value)}
            onBlur={() => setText(isoToDisplay(selDate))}
            onKeyDown={e => { if (e.key === 'Escape' || e.key === 'Enter') onClose(); }}
            placeholder="@today · @tomorrow · Dec 25 · 12/25…"
            className="w-full bg-app-s1 border border-app-ln rounded-lg px-2.5 py-1.5 text-xs text-app-t1 outline-none focus:border-app-ac transition-colors placeholder-app-t3/40"
            autoFocus
          />
        </div>

        {/* Calendar + Clock */}
        <div className="flex">
          <DateMiniCalendar
            selectedDate={selDate}
            onSelect={selectDate}
            month={calMonth}
            onMonthChange={setCalMonth}
          />
          {hasTime && (
            <div className="border-l border-app-ln">
              <DateClockWheel
                hour24={hour24}
                minute={minute}
                ampm={ampm}
                mode={clockMode}
                onHourSelect={handleHourSelect}
                onMinuteSelect={handleMinuteSelect}
                onAmpmChange={handleAmpmChange}
                onModeChange={setClockMode}
              />
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="border-t border-app-ln px-2.5 py-1.5 flex items-center justify-between">
          <button
            onMouseDown={e => { e.preventDefault(); toggleTime(); }}
            className="text-xs text-app-t3 hover:text-app-ac transition-colors"
          >
            {hasTime ? '⏱ Remove time' : '⏱ Add time'}
          </button>
          <div className="flex gap-1.5">
            <button
              onMouseDown={e => { e.preventDefault(); onChange(''); onClose(); }}
              className="px-2 py-1 text-xs text-app-t3 hover:text-app-dg transition-colors rounded"
            >
              Clear
            </button>
            <button
              onMouseDown={e => { e.preventDefault(); onChange(buildValue(selDate, hasTime, hour24, minute)); onClose(); }}
              className="px-2.5 py-1 text-xs text-app-ac-tx bg-app-ac hover:bg-app-ac/90 rounded-lg transition-colors"
            >
              Done
            </button>
          </div>
        </div>
      </div>
    </>,
    document.body,
  );
}

function DateMiniCalendar({ selectedDate, onSelect, month, onMonthChange }: {
  selectedDate: string;
  onSelect: (iso: string) => void;
  month: Date;
  onMonthChange: (d: Date) => void;
}) {
  const today = todayISO();
  const year = month.getFullYear();
  const mo = month.getMonth();
  const firstDow = new Date(year, mo, 1).getDay();
  const daysInMo = new Date(year, mo + 1, 0).getDate();
  const daysInPrev = new Date(year, mo, 0).getDate();

  const cells: { iso: string; day: number; outside?: boolean }[] = [];
  for (let i = firstDow - 1; i >= 0; i--)
    cells.push({ iso: localDateISO(new Date(year, mo - 1, daysInPrev - i)), day: daysInPrev - i, outside: true });
  for (let d = 1; d <= daysInMo; d++)
    cells.push({ iso: localDateISO(new Date(year, mo, d)), day: d });
  for (let d = 1; cells.length < 42; d++)
    cells.push({ iso: localDateISO(new Date(year, mo + 1, d)), day: d, outside: true });

  const MONTHS = ['January','February','March','April','May','June','July','August','September','October','November','December'];

  return (
    <div className="p-2 w-[220px] flex-shrink-0 select-none">
      <div className="flex items-center justify-between mb-1.5 px-0.5">
        <button
          onMouseDown={e => { e.preventDefault(); onMonthChange(new Date(year, mo - 1)); }}
          className="w-6 h-6 flex items-center justify-center rounded hover:bg-app-s3 text-app-t2 text-sm font-bold"
        >‹</button>
        <span className="text-xs font-semibold text-app-t1">{MONTHS[mo]} {year}</span>
        <button
          onMouseDown={e => { e.preventDefault(); onMonthChange(new Date(year, mo + 1)); }}
          className="w-6 h-6 flex items-center justify-center rounded hover:bg-app-s3 text-app-t2 text-sm font-bold"
        >›</button>
      </div>
      <div className="grid grid-cols-7 mb-0.5">
        {['S','M','T','W','T','F','S'].map((d, i) => (
          <div key={i} className="text-center text-[9px] text-app-t3 font-semibold py-0.5">{d}</div>
        ))}
      </div>
      <div className="grid grid-cols-7 gap-y-0.5">
        {cells.map((cell, i) => {
          const isSel = cell.iso === selectedDate;
          const isToday = cell.iso === today;
          return (
            <button
              key={i}
              onMouseDown={e => { e.preventDefault(); onSelect(cell.iso); }}
              className={[
                'h-7 rounded-full text-[11px] font-medium transition-colors',
                cell.outside ? 'text-app-t3/35' : '',
                isSel ? 'bg-app-ac text-app-ac-tx' : '',
                isToday && !isSel ? 'text-app-ac ring-1 ring-app-ac/40' : '',
                !isSel && !cell.outside ? 'hover:bg-app-s3' : '',
              ].join(' ')}
            >
              {cell.day}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function DateClockWheel({ hour24, minute, ampm, mode, onHourSelect, onMinuteSelect, onAmpmChange, onModeChange }: {
  hour24: number; minute: number; ampm: 'AM' | 'PM'; mode: 'hour' | 'minute';
  onHourSelect: (h: number) => void; onMinuteSelect: (m: number) => void;
  onAmpmChange: (ap: 'AM' | 'PM') => void; onModeChange: (m: 'hour' | 'minute') => void;
}) {
  const SIZE = 164;
  const cx = SIZE / 2; const cy = SIZE / 2; const r = 60;
  const displayHour12 = hour24 % 12 === 0 ? 12 : hour24 % 12;

  function clockPos(idx: number) {
    const angle = (idx / 12) * 2 * Math.PI - Math.PI / 2;
    return { x: cx + r * Math.cos(angle), y: cy + r * Math.sin(angle) };
  }

  const hourItems = Array.from({ length: 12 }, (_, i) => {
    const h = i + 1;
    return { h, pos: clockPos(h % 12), active: h === displayHour12 };
  });
  const minuteItems = Array.from({ length: 12 }, (_, i) => {
    const m = i * 5;
    return { m, pos: clockPos(i), active: m === minute };
  });

  const handPos = mode === 'hour' ? clockPos(displayHour12 % 12) : clockPos(minute / 5);

  return (
    <div className="p-3 flex flex-col items-center w-[180px] select-none">
      {/* HH:MM AM/PM display */}
      <div className="flex items-center gap-0.5 mb-2">
        <button
          onMouseDown={e => { e.preventDefault(); onModeChange('hour'); }}
          className={`text-xl font-mono tabular-nums px-1.5 py-0.5 rounded-lg transition-colors ${mode === 'hour' ? 'bg-app-ac text-app-ac-tx' : 'text-app-t1 hover:bg-app-s3'}`}
        >{String(displayHour12).padStart(2, '0')}</button>
        <span className="text-app-t3 text-xl font-bold">:</span>
        <button
          onMouseDown={e => { e.preventDefault(); onModeChange('minute'); }}
          className={`text-xl font-mono tabular-nums px-1.5 py-0.5 rounded-lg transition-colors ${mode === 'minute' ? 'bg-app-ac text-app-ac-tx' : 'text-app-t1 hover:bg-app-s3'}`}
        >{String(minute).padStart(2, '0')}</button>
        <div className="flex flex-col text-[11px] font-semibold ml-1 gap-0.5">
          {(['AM', 'PM'] as const).map(ap => (
            <button key={ap}
              onMouseDown={e => { e.preventDefault(); onAmpmChange(ap); }}
              className={`px-1 py-0.5 rounded transition-colors ${ampm === ap ? 'bg-app-ac/15 text-app-ac' : 'text-app-t3 hover:text-app-t2'}`}
            >{ap}</button>
          ))}
        </div>
      </div>

      {/* Clock face */}
      <div className="relative" style={{ width: SIZE, height: SIZE }}>
        <div className="absolute inset-0 rounded-full bg-app-s3" />
        {/* Hand SVG */}
        <svg className="absolute inset-0 pointer-events-none" width={SIZE} height={SIZE}>
          <line x1={cx} y1={cy} x2={handPos.x} y2={handPos.y} strokeWidth={2} strokeLinecap="round" stroke="var(--color-app-ac, currentColor)" />
          <circle cx={cx} cy={cy} r={3} fill="var(--color-app-ac, currentColor)" />
          <circle cx={handPos.x} cy={handPos.y} r={10} fill="var(--color-app-ac, currentColor)" opacity="0.25" />
        </svg>
        {/* Number buttons */}
        {(mode === 'hour' ? hourItems : minuteItems).map((item, i) => {
          const isH = mode === 'hour';
          const active = item.active;
          const pos = item.pos;
          const label = isH ? String((item as typeof hourItems[0]).h) : String((item as typeof minuteItems[0]).m).padStart(2, '0');
          return (
            <button
              key={i}
              onMouseDown={e => {
                e.preventDefault();
                if (isH) {
                  const h = (item as typeof hourItems[0]).h;
                  onHourSelect(ampm === 'PM' ? (h === 12 ? 12 : h + 12) : (h === 12 ? 0 : h));
                } else {
                  onMinuteSelect((item as typeof minuteItems[0]).m);
                }
              }}
              style={{ position: 'absolute', left: pos.x - 14, top: pos.y - 14, width: 28, height: 28, zIndex: 10 }}
              className={`flex items-center justify-center rounded-full text-[11px] font-semibold transition-colors
                ${active ? 'bg-app-ac text-app-ac-tx' : 'text-app-t2 hover:bg-app-s2'}`}
            >{label}</button>
          );
        })}
      </div>
    </div>
  );
}

// ── StatusCell ────────────────────────────────────────────────────────────────

type StatusOption = { key: string; label: string; colorKey: string };

const REVISIT_KEY = '__revisit__';
const REVISIT_OPTION: StatusOption = { key: REVISIT_KEY, label: 'Revisit', colorKey: 'purple' };

function StatusCell({
  value,
  statusOptions,
  onChange,
}: {
  value: string;
  statusOptions: StatusOption[];
  onChange: (v: string) => void;
}) {
  const [anchorRect, setAnchorRect] = useState<DOMRect | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const current = value === REVISIT_KEY ? REVISIT_OPTION : statusOptions.find(o => o.key === value);

  return (
    <div className="w-full h-full">
      <button
        ref={triggerRef}
        onClick={() => setAnchorRect(triggerRef.current?.getBoundingClientRect() ?? null)}
        className="w-full h-full min-h-[30px] flex items-center justify-center px-1 py-0.5"
      >
        {current ? (
          <span
            className="text-xs font-medium px-2 py-0.5 rounded w-full text-center text-white"
            style={{ backgroundColor: getColor(current.colorKey) }}
          >
            {current.label}
          </span>
        ) : (
          <span className="text-app-t3/40 text-xs">—</span>
        )}
      </button>
      {anchorRect && (
        <CellPopover anchorRect={anchorRect} onClose={() => setAnchorRect(null)} width={160}>
          <div className="py-1">
            {value && (
              <button
                onClick={() => { onChange(''); setAnchorRect(null); }}
                className="w-full text-left px-3 py-1.5 text-xs text-app-t3 hover:bg-app-s3 hover:text-app-t2"
              >
                Clear
              </button>
            )}
            {statusOptions.length === 0 && (
              <p className="px-3 py-2 text-xs text-app-t3/50">No statuses yet</p>
            )}
            {statusOptions.map(opt => (
              <button
                key={opt.key}
                onClick={() => { onChange(opt.key); setAnchorRect(null); }}
                className="w-full text-left px-3 py-1.5 text-xs hover:bg-app-s3"
              >
                <span
                  className="inline-block text-white text-xs font-medium px-2 py-0.5 rounded w-full text-center"
                  style={{ backgroundColor: getColor(opt.colorKey) }}
                >
                  {opt.label}
                </span>
              </button>
            ))}
          </div>
        </CellPopover>
      )}
    </div>
  );
}

// ── LinkCell ──────────────────────────────────────────────────────────────────

function LinkCell({ col, value, onChange }: { col: Column; value: string; onChange: (v: string) => void }) {
  const [pickerRect, setPickerRect] = useState<DOMRect | null>(null);
  const [notesRect, setNotesRect] = useState<DOMRect | null>(null);
  const linkRef = useRef<HTMLDivElement>(null);
  const notesRef = useRef<HTMLDivElement>(null);

  const { data: sourceBoards } = useQuery(orpcUtils.board.listBoards.queryOptions({ input: {} }));
  const sourceBoard = sourceBoards?.find(b => b.id === col.sourceBoardId);

  // Always fetch source data when there's a linked task (not just when picker is open)
  const { data: sourceData } = useQuery({
    ...orpcUtils.board.getBoardData.queryOptions({ input: { boardId: col.sourceBoardId! } }),
    enabled: !!col.sourceBoardId && (!!value || !!pickerRect),
  });

  const linkedTask = sourceData?.tasks.find(t => t.id === value);

  // Build imported column values for this specific linked task
  const importedRows = (col.importCols ?? []).flatMap(colId => {
    const srcCol = sourceData?.columns.find(c => c.id === colId);
    if (!srcCol || !linkedTask) return [];
    const raw = (linkedTask.fields as Record<string, string> | null)?.[colId] ?? '';
    let display = raw;
    if (srcCol.type === 'status') {
      display = srcCol.statusOptions?.find(o => o.key === raw)?.label ?? raw;
    }
    if (!display) return [];
    return [{ label: srcCol.label, value: display }];
  });

  const hasImported = importedRows.length > 0;

  return (
    <div className="w-full h-full flex flex-col">
      {/* ── Link row: click to pick / change the linked task ── */}
      <div
        ref={linkRef}
        onClick={() => col.sourceBoardId && setPickerRect(linkRef.current?.getBoundingClientRect() ?? null)}
        className="px-2 py-1.5 text-xs cursor-pointer hover:bg-app-s3/50 flex items-center gap-1 min-h-[30px]"
      >
        {linkedTask ? (
          <>
            <span className="text-app-ac flex-shrink-0">↗</span>
            <span className="text-app-t2 truncate">{linkedTask.name || '(unnamed)'}</span>
          </>
        ) : col.sourceBoardId ? (
          <span className="text-app-t3/50">Link item…</span>
        ) : (
          <span className="text-app-t3/30">—</span>
        )}
      </div>

      {/* ── Imported-data row: collapsible notes cell ── */}
      {linkedTask && hasImported && (
        <div
          ref={notesRef}
          onClick={e => { e.stopPropagation(); setNotesRect(notesRef.current?.getBoundingClientRect() ?? null); }}
          className="px-2 pb-1.5 text-[11px] text-app-t3 cursor-pointer hover:text-app-t2 border-t border-app-ln/40 transition-colors"
        >
          <span className="line-clamp-1">
            {importedRows.map(r => `${r.label}: ${r.value}`).join('  ·  ')}
          </span>
        </div>
      )}

      {/* ── Task picker popup ── */}
      {pickerRect && (
        <CellPopover anchorRect={pickerRect} onClose={() => setPickerRect(null)} width={256}>
          <div className="p-3">
            {!col.sourceBoardId ? (
              <p className="text-xs text-app-t3 text-center py-2">
                Configure this column's source board via the settings icon in the column header.
              </p>
            ) : (
              <>
                <p className="text-xs text-app-t3 mb-2">
                  From: <span className="text-app-t2">{sourceBoard?.name ?? '…'}</span>
                </p>
                {value && (
                  <button
                    onClick={() => { onChange(''); setPickerRect(null); }}
                    className="w-full text-left px-2 py-1 text-xs text-app-t3 hover:bg-app-s3 rounded mb-1"
                  >
                    Clear link
                  </button>
                )}
                <div className="max-h-48 overflow-y-auto space-y-0.5">
                  {!sourceData && <p className="text-xs text-app-t3/50 py-2 text-center">Loading…</p>}
                  {sourceData?.tasks.map(task => (
                    <button
                      key={task.id}
                      onClick={() => { onChange(task.id); setPickerRect(null); }}
                      className={`w-full text-left px-2 py-1.5 text-xs rounded hover:bg-app-s3 ${task.id === value ? 'bg-app-s3 text-app-t1' : 'text-app-t2'}`}
                    >
                      {task.name || '(unnamed)'}
                    </button>
                  ))}
                  {sourceData?.tasks.length === 0 && (
                    <p className="text-xs text-app-t3/50 py-2 text-center">No tasks in source board</p>
                  )}
                </div>
              </>
            )}
          </div>
        </CellPopover>
      )}

      {/* ── Imported data expanded popup ── */}
      {notesRect && (
        <CellPopover anchorRect={notesRect} onClose={() => setNotesRect(null)} width={280}>
          <div className="p-3 space-y-2">
            <p className="text-[10px] font-semibold text-app-t3 uppercase tracking-wider mb-2">
              From: {linkedTask.name || '(unnamed)'}
            </p>
            {importedRows.map((row, i) => (
              <div key={i}>
                <p className="text-[10px] text-app-t3/60 uppercase tracking-wider mb-0.5">{row.label}</p>
                <p className="text-xs text-app-t1 whitespace-pre-wrap">{row.value}</p>
              </div>
            ))}
          </div>
        </CellPopover>
      )}
    </div>
  );
}

// ── LocationCell ──────────────────────────────────────────────────────────────

const MAPS_API_KEY = (import.meta as { env?: Record<string, string> }).env?.VITE_GOOGLE_MAPS_API_KEY;

let _mapsReady = false;
let _mapsLoading = false;
const _mapsCallbacks: (() => void)[] = [];

function loadMapsScript(onReady: () => void) {
  if (_mapsReady) { onReady(); return; }
  _mapsCallbacks.push(onReady);
  if (_mapsLoading) return;
  _mapsLoading = true;
  const s = document.createElement('script');
  s.src = `https://maps.googleapis.com/maps/api/js?key=${MAPS_API_KEY}&v=weekly&loading=async`;
  s.async = true;
  s.onload = () => { _mapsReady = true; _mapsLoading = false; _mapsCallbacks.splice(0).forEach(cb => cb()); };
  s.onerror = () => { _mapsLoading = false; _mapsCallbacks.length = 0; };
  document.head.appendChild(s);
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type MapsSuggestion = { placePrediction: { text: { text: string }; toPlace: () => any } };

function LocationCell({ value, onChange, onSetTaskName }: { value: string; onChange: (v: string) => void; onSetTaskName?: (name: string) => void }) {
  const [anchorRect, setAnchorRect] = useState<DOMRect | null>(null);
  const [draft, setDraft] = useState('');
  const [suggestions, setSuggestions] = useState<MapsSuggestion[]>([]);
  const [confirmedAddr, setConfirmedAddr] = useState<string | null>(null);
  const triggerRef = useRef<HTMLDivElement>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const sessionTokenRef = useRef<any>(null);

  function open() {
    setDraft(value);
    setSuggestions([]);
    setConfirmedAddr(null);
    setAnchorRect(triggerRef.current?.getBoundingClientRect() ?? null);
  }

  function close() {
    if (!confirmedAddr) {
      const v = draft.trim();
      if (v !== value) onChange(v);
    }
    setAnchorRect(null);
    setSuggestions([]);
    setConfirmedAddr(null);
    sessionTokenRef.current = null;
  }

  async function fetchSuggestions(text: string) {
    if (!text.trim() || !MAPS_API_KEY) { setSuggestions([]); return; }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const g = (window as any).google;
    if (!g?.maps?.importLibrary) { setSuggestions([]); return; }
    try {
      const { AutocompleteSuggestion, AutocompleteSessionToken } = await g.maps.importLibrary('places');
      if (!sessionTokenRef.current) sessionTokenRef.current = new AutocompleteSessionToken();
      const result = await AutocompleteSuggestion.fetchAutocompleteSuggestions({ input: text, sessionToken: sessionTokenRef.current });
      setSuggestions(result.suggestions ?? []);
    } catch { setSuggestions([]); }
  }

  function handleInput(text: string) {
    setDraft(text);
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => fetchSuggestions(text), 300);
  }

  async function selectSuggestion(s: MapsSuggestion) {
    const place = s.placePrediction.toPlace();
    await place.fetchFields({ fields: ['formattedAddress'] });
    const addr: string = place.formattedAddress ?? '';
    if (addr) {
      onChange(addr);
      setDraft(addr);
    }
    setSuggestions([]);
    sessionTokenRef.current = null;
    if (addr && onSetTaskName) {
      setConfirmedAddr(addr);
    } else {
      setAnchorRect(null);
    }
  }

  useEffect(() => {
    if (MAPS_API_KEY && !_mapsReady && !_mapsLoading) loadMapsScript(() => {});
  }, []);

  return (
    <div className="w-full h-full">
      <div
        ref={triggerRef}
        onClick={open}
        className="px-2 py-1.5 text-xs text-app-t2 truncate cursor-pointer hover:bg-app-s3/50 rounded min-h-[30px] flex items-center gap-1.5"
      >
        {value ? (
          <>
            <span className="text-app-ac flex-shrink-0">
              <svg width="10" height="12" viewBox="0 0 24 24" fill="currentColor"><path d="M12 2C8.13 2 5 5.13 5 9c0 5.25 7 13 7 13s7-7.75 7-13c0-3.87-3.13-7-7-7zm0 9.5c-1.38 0-2.5-1.12-2.5-2.5s1.12-2.5 2.5-2.5 2.5 1.12 2.5 2.5-1.12 2.5-2.5 2.5z"/></svg>
            </span>
            <span className="truncate">{value}</span>
          </>
        ) : (
          <span className="text-app-t3/50">Set location…</span>
        )}
      </div>
      {anchorRect && (
        <CellPopover anchorRect={anchorRect} onClose={close} width={300}>
          <div className="p-2">
            {confirmedAddr ? (
              <div className="space-y-2 py-1">
                <p className="text-xs text-app-t3 px-1">Use as task title?</p>
                <p className="text-xs font-medium text-app-t1 px-1 truncate">{confirmedAddr.split(',')[0].trim()}</p>
                <div className="flex gap-1.5 pt-0.5">
                  <button
                    onMouseDown={e => e.preventDefault()}
                    onClick={() => {
                      onSetTaskName!(confirmedAddr.split(',')[0].trim());
                      setAnchorRect(null);
                      setConfirmedAddr(null);
                    }}
                    className="flex-1 px-2 py-1.5 text-xs bg-app-ac text-app-ac-tx rounded hover:opacity-90 font-medium"
                  >
                    Yes, use as title
                  </button>
                  <button
                    onMouseDown={e => e.preventDefault()}
                    onClick={() => { setAnchorRect(null); setConfirmedAddr(null); }}
                    className="flex-1 px-2 py-1.5 text-xs text-app-t2 hover:bg-app-s3 rounded border border-app-ln"
                  >
                    Skip
                  </button>
                </div>
              </div>
            ) : (
              <>
                <input
                  value={draft}
                  onChange={e => handleInput(e.target.value)}
                  autoFocus
                  placeholder={MAPS_API_KEY ? 'Search for an address…' : 'Enter an address…'}
                  className="w-full bg-transparent text-sm text-app-t1 outline-none placeholder-app-t3/50 px-1 py-1"
                  onKeyDown={e => {
                    if (e.key === 'Escape') setAnchorRect(null);
                    if (e.key === 'Enter') {
                      if (suggestions.length > 0) selectSuggestion(suggestions[0]);
                      else close();
                    }
                  }}
                />
                {suggestions.length > 0 && (
                  <div className="mt-1 border-t border-app-ln/60 pt-1">
                    {suggestions.map((s, i) => (
                      <button
                        key={i}
                        onMouseDown={e => e.preventDefault()}
                        onClick={() => selectSuggestion(s)}
                        className="w-full text-left px-2 py-1.5 text-xs text-app-t2 hover:bg-app-s3 rounded flex items-center gap-2"
                      >
                        <span className="text-app-t3 flex-shrink-0">
                          <svg width="9" height="11" viewBox="0 0 24 24" fill="currentColor"><path d="M12 2C8.13 2 5 5.13 5 9c0 5.25 7 13 7 13s7-7.75 7-13c0-3.87-3.13-7-7-7zm0 9.5c-1.38 0-2.5-1.12-2.5-2.5s1.12-2.5 2.5-2.5 2.5 1.12 2.5 2.5-1.12 2.5-2.5 2.5z"/></svg>
                        </span>
                        <span className="truncate">{s.placePrediction.text.text}</span>
                      </button>
                    ))}
                  </div>
                )}
                {(draft.trim() || value) && (
                  <div className="mt-1 border-t border-app-ln/60 pt-1 space-y-0.5">
                    {onSetTaskName && (
                      <button
                        onMouseDown={e => e.preventDefault()}
                        onClick={() => {
                          const addr = draft.trim() || value;
                          if (addr !== value) onChange(addr);
                          onSetTaskName(addr.split(',')[0].trim());
                          setAnchorRect(null);
                          setSuggestions([]);
                          sessionTokenRef.current = null;
                        }}
                        className="w-full text-left px-1 py-1 text-xs text-app-t3 hover:text-app-t1 hover:bg-app-s3 rounded flex items-center gap-1.5"
                      >
                        <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/></svg>
                        Use street as task title
                      </button>
                    )}
                    {value && (
                      <button
                        onMouseDown={e => e.preventDefault()}
                        onClick={() => { onChange(''); setAnchorRect(null); }}
                        className="w-full text-left px-1 py-1 text-xs text-app-t3 hover:text-app-t2 hover:bg-app-s3 rounded"
                      >
                        Clear location
                      </button>
                    )}
                  </div>
                )}
              </>
            )}
          </div>
        </CellPopover>
      )}
    </div>
  );
}

// ── FormulaCell ───────────────────────────────────────────────────────────────

/**
 * Evaluate a formula expression against a row's field values.
 *
 * Column references: "Column Label" (double-quoted, case-insensitive).
 * Example:  "Notes" / 3   →  resolves Notes column value, divides by 3
 */
function computeFormula(
  formula: string,
  allColumns: Column[],
  rowFields: Record<string, string>,
): string {
  if (!formula.trim()) return '';

  // Replace every "Column Label" reference with the column's numeric value
  let expression = formula.replace(/"([^"]*)"/g, (_match, label: string) => {
    const col = allColumns.find(c => c.label.toLowerCase() === label.toLowerCase());
    if (!col) return '0';
    const raw = rowFields[col.id] ?? '';
    const num = parseFloat(raw);
    return isNaN(num) ? '0' : String(num);
  });

  // Whitelist: only digits, arithmetic operators, parens, decimal points, whitespace
  if (!/^[\d\s+\-*/().]+$/.test(expression)) return '?';

  try {
    // eslint-disable-next-line no-new-func
    const result = new Function('return (' + expression + ')')() as unknown;
    if (typeof result !== 'number' || !isFinite(result)) return '?';
    // Trim floating-point noise (e.g. 0.30000000000000004 → 0.3)
    return String(parseFloat(result.toFixed(10)));
  } catch {
    return '?';
  }
}

function FormulaCell({ col, allColumns, rowFields }: {
  col: Column;
  allColumns: Column[];
  rowFields: Record<string, string>;
}) {
  const result = computeFormula(col.formula ?? '', allColumns, rowFields);
  const isEmpty = !col.formula?.trim();
  const isError = result === '?';

  return (
    <div className={`px-2 py-1.5 text-xs min-h-[30px] flex items-center tabular-nums select-none ${
      isEmpty ? 'text-app-t3/30' :
      isError ? 'text-amber-600/70 italic' :
      'text-app-t2'
    }`}>
      {isEmpty ? '—' : isError ? 'formula error' : result}
    </div>
  );
}
