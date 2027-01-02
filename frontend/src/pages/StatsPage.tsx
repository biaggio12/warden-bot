import { useState, type ReactNode } from 'react';
import { endpoints } from '../api/endpoints';
import type { CountRow, MyReports, ReportOutcome, Stats, StatsPeriod, StatsRange } from '../api/types';
import CollapsibleSection from '../components/CollapsibleSection';
import MonsterImage from '../components/MonsterImage';
import { TrophyIcon } from '../components/Icons';
import { PageHead } from '../components/PageHead';
import SegmentBar from '../components/SegmentBar';
import { useAsync } from '../lib/useAsync';

type Choice = '7d' | '30d' | 'custom';
type Range = StatsRange;

const PERIODS: { value: Choice; label: string }[] = [
  { value: '7d', label: '7 days' },
  { value: '30d', label: '30 days' },
  { value: 'custom', label: 'Custom' },
];

const PERIOD_KEY = 'warden-tracker.stats-period';
const RANGE_KEY = 'warden-tracker.stats-range';
/** Longest custom window the API accepts. */
const MAX_RANGE_DAYS = 366;

const DAY_MS = 86_400_000;
const isoDay = (date: Date) => date.toISOString().slice(0, 10);
const todayIso = () => isoDay(new Date());
const daysBetween = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / DAY_MS) + 1;
const isDay = (value: unknown): value is string => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value);

function rangeProblem({ from, to }: Range): string | null {
  if (!isDay(from) || !isDay(to)) return 'Pick both dates.';
  if (from > to) return 'The start date is after the end date.';
  if (daysBetween(from, to) > MAX_RANGE_DAYS) return `Pick at most ${MAX_RANGE_DAYS} days.`;
  return null;
}

function readPeriod(): Choice {
  try {
    const saved = localStorage.getItem(PERIOD_KEY);
    return saved === '7d' || saved === 'custom' ? saved : '30d';
  } catch {
    return '30d';
  }
}

function readRange(): Range {
  try {
    const saved = JSON.parse(localStorage.getItem(RANGE_KEY) ?? 'null') as Partial<Range> | null;
    if (saved && isDay(saved.from) && isDay(saved.to) && !rangeProblem(saved as Range)) return saved as Range;
  } catch {
    // fall through to the default
  }
  return { from: isoDay(new Date(Date.now() - 13 * DAY_MS)), to: todayIso() };
}

function remember(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // per-view only
  }
}

const dayFormat = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const formatDay = (date: string) => dayFormat.format(new Date(`${date}T00:00:00Z`));
const formatRange = ({ from, to }: Range) => (from === to ? formatDay(from) : `${formatDay(from)} – ${formatDay(to)}`);
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** The chosen period, remembered and shared by both sides of the Stats tab, with its picker. */
export function useStatsPeriod() {
  const [period, setPeriodState] = useState<Choice>(readPeriod);
  const [range, setRange] = useState<Range>(readRange);
  const [draft, setDraft] = useState<Range>(range);
  const draftProblem = rangeProblem(draft);
  const periodLabel = period === 'custom' ? formatRange(range) : PERIODS.find((p) => p.value === period)!.label.toLowerCase();

  function setPeriod(next: Choice) {
    remember(PERIOD_KEY, next);
    setPeriodState(next);
  }

  function editDraft(patch: Partial<Range>) {
    const next = { ...draft, ...patch };
    setDraft(next);
    if (!rangeProblem(next)) {
      remember(RANGE_KEY, JSON.stringify(next));
      setRange(next);
    }
  }

  const picker = (
    <div className="flex flex-col items-end gap-3">
      <div role="radiogroup" aria-label="Period" className="cells">
        {PERIODS.map((p) => (
          <button
            key={p.value}
            type="button"
            role="radio"
            aria-checked={period === p.value}
            onClick={() => setPeriod(p.value)}
            className={`cell px-4 ${period === p.value ? 'cell-on' : ''}`}
          >
            {p.label}
          </button>
        ))}
      </div>
      {period === 'custom' && (
        <div className="flex flex-wrap items-end justify-end gap-2">
          <label className="flex flex-col gap-1">
            <span className="label">From</span>
            <input
              type="date"
              className="input w-auto"
              value={draft.from}
              max={draft.to || todayIso()}
              onChange={(e) => editDraft({ from: e.target.value })}
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className="label">To</span>
            <input
              type="date"
              className="input w-auto"
              value={draft.to}
              min={draft.from || undefined}
              max={todayIso()}
              onChange={(e) => editDraft({ to: e.target.value })}
            />
          </label>
          {draftProblem && (
            <p role="alert" className="w-full text-right text-sm text-hp">
              {draftProblem}
            </p>
          )}
        </div>
      )}
    </div>
  );

  return { period, range, periodLabel, picker };
}

export default function StatsPage() {
  const { period, range, periodLabel, picker } = useStatsPeriod();
  const stats = useAsync(() => endpoints.stats(period, range), [period, range.from, range.to]);
  const data = stats.data;

  return (
    <>
      <PageHead
        title="Stats"
        lead="Who reports the most Wardens, and what turns up where."
        aside={picker}
      />

      {stats.error && !data && <p className="panel p-4 text-hp">{stats.error.message}</p>}

      {data && (
        <div className={`space-y-8 transition-opacity duration-(--dur-short) ${stats.loading ? 'opacity-60' : ''}`}>
          <dl className="panel grid grid-cols-2 lg:grid-cols-4">
            <StatTile label="Reports" value={data.totals.reports} />
            <StatTile label="Active now" value={data.totals.active_now} />
            <StatTile label="Reporters" value={data.totals.reporters} />
            <StatTile
              label="Your rank"
              value={data.you.rank ? `#${data.you.rank}` : 'None'}
              note={data.you.rank ? `of ${data.you.reporters}` : 'no reports yet'}
            />
          </dl>

          <DailyChart days={data.reports_per_day} />

          <div className="grid items-start gap-x-8 gap-y-8 lg:grid-cols-[minmax(0,1fr)_24rem]">
            <Leaderboard
              id="stats-reporters"
              title="Top reporters"
              rows={data.leaderboard.map((row) => ({ ...row, value: row.reports }))}
              unit={['report', 'reports']}
              empty="No reports in this period yet."
            />
            <YourStats you={data.you} periodLabel={periodLabel} />
          </div>

          <Leaderboard
            id="stats-points"
            title="Points"
            rows={(data.points_leaderboard ?? []).map((row) => ({ ...row, value: row.points }))}
            unit={['point', 'points']}
            empty="No confirmed reports in this period yet."
            note={
              `You: ${plural(data.you.points ?? 0, 'point')}${data.you.points_rank ? ` (#${data.you.points_rank})` : ''}. ` +
              'A report scores once it is confirmed (💀 Dead, or another player clicks 🏃 OMW or marks it killed) ' +
              'and nobody reported the same Warden in the 10 minutes before. Harder Wardens are worth more: ' +
              'Harmless 1 · Trivial 2 · Easy 3 · Medium 4 · Hard 10 · Challenging 25. ' +
              'Duel others with /duel on Discord, optionally for points: the winner takes the stake from the loser.'
            }
          />

          <MyReportsSection period={period} range={range} periodLabel={periodLabel} />

          <BestiaryLeaders rows={data.bestiary_leaderboard ?? []} />

          <div className="grid items-start gap-8 md:grid-cols-2">
            <TopList id="stats-monsters" title="Most reported monsters" rows={data.top_monsters} />
            <TopList
              id="stats-rarest"
              title="Rarest monsters"
              rows={data.rarest_monsters.rows}
              note="Fewest reports, all time."
            >
              <NeverReported names={data.rarest_monsters.never_reported} />
            </TopList>
          </div>
        </div>
      )}
    </>
  );
}

/** A panel that folds down to its heading; open until the player closes it. */
function StatsPanel({ id, title, icon, children }: { id: string; title: string; icon?: ReactNode; children: ReactNode }) {
  return (
    <CollapsibleSection id={id} title={title} icon={icon} defaultOpen className="panel p-5 sm:p-6" bodyClassName="">
      {children}
    </CollapsibleSection>
  );
}

export function StatTile({ label, value, note }: { label: string; value: number | string; note?: string }) {
  return (
    <div className="border-outline p-4 sm:p-5 nth-[n+2]:border-l-3 max-lg:nth-3:border-l-0 max-lg:nth-[n+3]:border-t-3">
      <dt className="text-sm text-muted">{label}</dt>
      <dd className="mt-2 text-4xl leading-none font-bold tabular-nums">{value}</dd>
      {note && <dd className="mt-1.5 text-sm text-muted">{note}</dd>}
    </div>
  );
}

/** One series (reports per day): single hue, no legend; hover shows the exact value. */
export function DailyChart({ days }: { days: Stats['reports_per_day'] }) {
  const [hovered, setHovered] = useState<number | null>(null);
  const max = Math.max(1, ...days.map((d) => d.count));
  const total = days.reduce((sum, d) => sum + d.count, 0);
  const active = hovered === null ? null : days[hovered];
  const title = 'Reports per day';

  return (
    <StatsPanel id="stats-daily" title={title}>
      <p className="mt-1 text-sm text-muted tabular-nums" aria-live="polite">
        {active ? (
          <>
            <span className="font-semibold text-ink">{plural(active.count, 'report')}</span> on {formatDay(active.date)}
          </>
        ) : (
          plural(total, 'report')
        )}
      </p>

      <div className="relative mt-8 h-44" onMouseLeave={() => setHovered(null)} aria-hidden="true">
        <div className="absolute inset-x-0 top-0 border-t-2 border-dashed border-rule" />
        <span className="absolute -top-6 left-0 text-sm text-muted tabular-nums">{max}</span>
        <div className="absolute inset-x-0 bottom-0 border-t-3 border-outline" />
        <div className="relative flex h-full items-end gap-[2px]">
          {days.map((day, i) => (
            <div key={day.date} className="flex h-full flex-1 cursor-default items-end" onMouseEnter={() => setHovered(i)}>
              <div
                className={`w-full bg-chart transition-opacity duration-(--dur-micro) ${hovered !== null && hovered !== i ? 'opacity-40' : ''}`}
                style={{ height: day.count ? `${Math.max(2, (day.count / max) * 100)}%` : 0 }}
              />
            </div>
          ))}
        </div>
      </div>
      <div className="mt-2 flex justify-between text-xs text-muted tabular-nums" aria-hidden="true">
        <span>{days[0] && formatDay(days[0].date)}</span>
        <span>{days.length > 2 && formatDay(days[Math.floor(days.length / 2)]!.date)}</span>
        <span>{days.at(-1) && formatDay(days.at(-1)!.date)}</span>
      </div>

      <table className="sr-only">
        <caption>{title}</caption>
        <thead>
          <tr>
            <th>Day</th>
            <th>Reports</th>
          </tr>
        </thead>
        <tbody>
          {days.map((d) => (
            <tr key={d.date}>
              <td>{formatDay(d.date)}</td>
              <td>{d.count}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </StatsPanel>
  );
}

const MEDALS = ['bg-medal-1', 'bg-medal-2', 'bg-medal-3'];

interface LeaderRow {
  rank: number;
  player: string;
  value: number;
  is_you: boolean;
}

export function Leaderboard({
  id,
  title,
  rows,
  unit,
  empty,
  note,
}: {
  id: string;
  title: string;
  rows: LeaderRow[];
  unit: [singular: string, plural: string];
  empty: string;
  note?: string;
}) {
  return (
    <StatsPanel id={id} title={title} icon={<TrophyIcon className="h-5 w-5 shrink-0 text-accent-text" />}>
      {note && <p className="mt-1 text-sm text-muted">{note}</p>}
      {rows.length === 0 ? (
        <Empty text={empty} />
      ) : (
        <ol className="mt-4 space-y-2">
          {rows.map((row) => (
            <li
              key={`${row.rank}-${row.player}`}
              className={`flex items-center gap-3 border-2 px-3 py-2 ${row.is_you ? 'border-accent bg-accent-soft' : 'border-rule bg-paper-3'}`}
            >
              <RankBadge rank={row.rank} />
              <span className="min-w-0 flex-1 truncate font-semibold">
                {row.player}
                {row.is_you && <span className="ml-2 text-sm font-semibold text-accent-text">you</span>}
              </span>
              <span className="text-xl font-bold tabular-nums">
                {row.value} <span className="sr-only">{row.value === 1 ? unit[0] : unit[1]}</span>
              </span>
            </li>
          ))}
        </ol>
      )}
    </StatsPanel>
  );
}

function RankBadge({ rank }: { rank: number }) {
  return (
    <span
      className={`flex h-9 w-9 shrink-0 items-center justify-center text-lg font-bold tabular-nums ${
        MEDALS[rank - 1] ? `${MEDALS[rank - 1]} text-accent-ink outline-2 outline-outline` : 'text-muted'
      }`}
    >
      {rank}
    </span>
  );
}

/** Characters ranked by how much of the bestiary they have marked; the bar fills like XP. */
function BestiaryLeaders({ rows }: { rows: Stats['bestiary_leaderboard'] }) {
  return (
    <StatsPanel id="stats-bestiary" title="Bestiary leaders">
      <p className="mt-1 text-sm text-muted">All time, by character</p>
      {rows.length === 0 ? (
        <Empty text="No character has marked a monster yet." />
      ) : (
        <ol className="mt-4 grid gap-2 lg:grid-cols-2 lg:gap-x-4">
          {rows.map((row) => (
            <li
              key={`${row.rank}-${row.character}-${row.server_name}`}
              className={`flex items-center gap-3 border-2 px-3 py-2 ${row.is_you ? 'border-accent bg-accent-soft' : 'border-rule bg-paper-3'}`}
            >
              <RankBadge rank={row.rank} />
              <div className="min-w-0 flex-1">
                <div className="flex items-baseline justify-between gap-2">
                  <span className="truncate font-semibold">
                    {row.character} <span className="font-normal text-muted">({row.server_name})</span>
                    {row.is_you && <span className="ml-2 text-sm font-semibold text-accent-text">you</span>}
                  </span>
                  <span className="shrink-0 font-bold tabular-nums">
                    {row.killed}
                    <span className="font-normal text-muted">/{row.total}</span>
                  </span>
                </div>
                <SegmentBar value={row.total ? row.killed / row.total : 0} kind="xp" className="mt-1.5" />
              </div>
            </li>
          ))}
        </ol>
      )}
    </StatsPanel>
  );
}

function YourStats({ you, periodLabel }: { you: Stats['you']; periodLabel: string }) {
  return (
    <StatsPanel id="stats-you" title="Your stats">
      <dl className="mt-4 grid grid-cols-2 gap-4">
        <div>
          <dt className="text-sm text-muted">Reports, {periodLabel}</dt>
          <dd className="mt-1 text-3xl leading-none font-bold tabular-nums">{you.reports}</dd>
        </div>
        <div>
          <dt className="text-sm text-muted">Reports, all time</dt>
          <dd className="mt-1 text-3xl leading-none font-bold tabular-nums">{you.reports_all_time}</dd>
        </div>
      </dl>
      <h3 className="mt-6 mb-3">Bestiary progress</h3>
      {you.characters.length === 0 ? (
        <Empty text="Add a character to track its bestiary." />
      ) : (
        <ul className="space-y-3">
          {you.characters.map((c) => {
            const share = c.total ? c.killed / c.total : 0;
            return (
              <li key={`${c.name}-${c.server_name}`}>
                <div className="flex items-baseline justify-between gap-2 text-sm">
                  <span className="truncate font-semibold">
                    {c.name} <span className="font-normal text-muted">({c.server_name})</span>
                  </span>
                  <span className="text-muted tabular-nums">
                    {c.killed}/{c.total}, {Math.round(share * 100)}%
                  </span>
                </div>
                <SegmentBar value={share} kind="xp" className="mt-1.5" />
              </li>
            );
          })}
        </ul>
      )}
    </StatsPanel>
  );
}

/** Ranked rows with the value as text; the bar under each is a visual aid only. `unclaimed` rows (in nobody's bestiary) are tagged. */
export function TopList({
  id,
  title,
  rows,
  note,
  children,
}: {
  id: string;
  title: string;
  rows: (CountRow & { unclaimed?: boolean })[];
  note?: string;
  children?: ReactNode;
}) {
  const max = Math.max(1, ...rows.map((r) => r.count));
  return (
    <StatsPanel id={id} title={title}>
      {note && <p className="mt-1 text-sm text-muted">{note}</p>}
      {rows.length === 0 ? (
        <Empty text="Nothing yet." />
      ) : (
        <ol className="mt-4 space-y-2.5">
          {rows.map((row) => (
            <li key={row.label} title={`${row.label}: ${plural(row.count, 'report')}`}>
              <div className="flex items-baseline justify-between gap-3 text-sm">
                <span className="truncate">
                  {row.label}
                  {row.unclaimed && <span className="ml-2 font-semibold text-accent-text">nobody has it</span>}
                </span>
                <span className="font-bold tabular-nums">{row.count}</span>
              </div>
              <div className="mt-1 h-2.5 border-2 border-outline bg-paper-3" aria-hidden="true">
                <div className="h-full origin-left bg-chart" style={{ transform: `scaleX(${row.count / max})` }} />
              </div>
            </li>
          ))}
        </ol>
      )}
      {children}
    </StatsPanel>
  );
}

/** Folded list of the monsters nobody ever reported; hundreds of them, hence the filter and the scroll. */
function NeverReported({ names }: { names: string[] }) {
  const [query, setQuery] = useState('');
  if (names.length === 0) return null;
  const needle = query.trim().toLowerCase();
  const shown = names.filter((name) => name.toLowerCase().includes(needle));

  return (
    <details className="mt-5 text-sm">
      <summary className="cursor-pointer font-semibold">{plural(names.length, 'monster')} never reported</summary>
      <input
        type="search"
        className="input mt-3"
        placeholder="Search"
        aria-label="Search monsters never reported"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      {shown.length === 0 ? (
        <p className="mt-3 text-muted">No match: it has been reported, or there is no such monster.</p>
      ) : (
        <ul tabIndex={0} aria-label="Monsters never reported" className="mt-3 max-h-60 space-y-1.5 overflow-y-auto pr-3">
          {shown.map((name) => (
            <li key={name}>{name}</li>
          ))}
        </ul>
      )}
    </details>
  );
}

function Empty({ text }: { text: string }) {
  return <p className="mt-4 border-3 border-dashed border-rule px-4 py-6 text-sm text-muted">{text}</p>;
}

const OUTCOMES: Record<ReportOutcome, { label: string; why: string; className: string }> = {
  counted: { label: 'Counted', why: 'Confirmed: closed with Dead, or another player clicked OMW or marked it killed.', className: 'border-accent text-accent-text' },
  waiting: { label: 'Waiting', why: 'Still up: it counts once it is closed with Dead, or another player clicks OMW or marks it killed.', className: 'border-ink-2 text-ink-2' },
  unconfirmed: { label: 'Not confirmed', why: 'It ran out and nobody confirmed it.', className: 'border-rule text-muted' },
  duplicate: { label: 'Duplicate', why: 'The same Warden had been reported shortly before.', className: 'border-rule text-muted' },
};

const reportTime = new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

/** My reports in the period: which earned points, which did not, and why. */
function MyReportsSection({ period, range, periodLabel }: { period: StatsPeriod; range: StatsRange; periodLabel: string }) {
  const mine = useAsync<MyReports>(() => endpoints.myReports(period, range), [period, range.from, range.to]);
  const data = mine.data;

  return (
    <StatsPanel id="my-reports" title="Your reports and points">
      {mine.error && <p className="mt-3 text-sm text-hp">{mine.error.message}</p>}
      {data && data.total === 0 && <Empty text={`You have not reported a Warden ${period === 'custom' ? 'in' : 'in the last'} ${periodLabel}.`} />}
      {data && data.total > 0 && (
        <div className={`transition-opacity duration-(--dur-short) ${mine.loading ? 'opacity-60' : ''}`}>
          <p className="mt-2 text-sm text-muted">
            {plural(data.points, 'point')} from {plural(data.total, 'report')}, {periodLabel}. Duel stakes are not included.
          </p>
          <ul className="mt-4 flex flex-wrap gap-2 text-sm" aria-label="Reports by outcome">
            {(Object.keys(OUTCOMES) as ReportOutcome[])
              .filter((o) => data.outcomes[o] > 0)
              .map((o) => (
                <li key={o} className={`border-2 px-2 py-0.5 ${OUTCOMES[o].className}`} title={OUTCOMES[o].why}>
                  {OUTCOMES[o].label}: <span className="font-semibold tabular-nums">{data.outcomes[o]}</span>
                </li>
              ))}
          </ul>
          <ol className="mt-4 divide-y-2 divide-rule text-sm">
            {data.reports.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
                <time dateTime={r.created_at} className="w-36 shrink-0 text-muted tabular-nums">
                  {reportTime.format(new Date(r.created_at))}
                </time>
                <MonsterImage src={r.image_url} className="h-8 w-8" />
                <span className="min-w-0 flex-1">
                  <strong>{r.monster}</strong> <span className="text-muted">{r.server_name}</span>
                  <span className="block text-muted">{OUTCOMES[r.outcome].why}</span>
                </span>
                <span className={`shrink-0 border-2 px-1.5 text-xs ${OUTCOMES[r.outcome].className}`}>{OUTCOMES[r.outcome].label}</span>
                <span className="w-16 shrink-0 text-right font-semibold tabular-nums">{r.points > 0 ? `+${r.points}` : '0'}</span>
              </li>
            ))}
          </ol>
          {data.total > data.reports.length && <p className="mt-3 text-sm text-muted">Showing your newest {data.reports.length}.</p>}
        </div>
      )}
    </StatsPanel>
  );
}
