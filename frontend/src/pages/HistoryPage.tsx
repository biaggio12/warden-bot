import { useEffect, useRef, useState } from 'react';
import { needsBossRole } from '../api/client';
import { endpoints } from '../api/endpoints';
import type { AlertKind, Boss, HistoryEntry, Monster } from '../api/types';
import BossRoleNeeded from '../components/BossRoleNeeded';
import { ChevronIcon } from '../components/Icons';
import MonsterCombobox from '../components/MonsterCombobox';
import MonsterImage from '../components/MonsterImage';
import { PageHead } from '../components/PageHead';
import RemindLoot from '../components/RemindLoot';
import { dayString, dayWindow } from '../lib/dates';
import { playerName } from '../lib/playerName';
import { useAsync } from '../lib/useAsync';

const timeFormat = new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

const STATUS: Record<HistoryEntry['status'], { label: string; className: string }> = {
  ACTIVE: { label: 'Active', className: 'border-accent text-accent-text' },
  KILLED: { label: 'Killed', className: 'border-ink-2 text-ink-2' },
  EXPIRED: { label: 'Expired', className: 'border-rule text-muted' },
};

/** Who clicked the buttons under a boss's alerts: the counts, unfolding to the names. Nothing when nobody did. */
function Players({ entry }: { entry: HistoryEntry }) {
  const lists = [
    { label: 'On site', players: entry.on_site ?? [] },
    { label: 'On my way', players: entry.on_my_way ?? [] },
  ].filter((list) => list.players.length > 0);
  if (lists.length === 0) return null;
  return (
    <details className="group mt-1">
      <summary className="flex w-fit cursor-pointer list-none items-center gap-1 py-1 font-semibold text-ink-2 hover:text-ink [&::-webkit-details-marker]:hidden">
        {lists.map((list) => `${list.label} (${list.players.length})`).join(' · ')}
        <ChevronIcon className="h-4 w-4 transition-transform duration-(--dur-micro) group-open:rotate-180" />
      </summary>
      <div className="flex flex-wrap gap-x-8 gap-y-2 pb-1">
        {lists.map(({ label, players }) => (
          <div key={label}>
            <p className="text-muted">{label}</p>
            <ul aria-label={label}>
              {players.map((player, i) => (
                <li key={i}>{playerName(player, 'unknown player')}</li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </details>
  );
}

/** The loot screenshots asked for (the reporter and admins see it): who still owes one, then who sent theirs. */
function Loot({ loot }: { loot: NonNullable<HistoryEntry['loot']> }) {
  const of = (status: (typeof loot.players)[number]['status']) => loot.players.filter((p) => p.status === status);
  const [missing, sent] = [of('WAITING'), of('SENT')];
  const others = [
    ...of('NO_LOOT').map((p) => ({ p, why: 'no loot' })),
    ...of('ABSENT').map((p) => ({ p, why: 'says they were not there' })),
    ...of('EXCUSED').map((p) => ({ p, why: 'excused by an admin' })),
  ];
  const name = (p: (typeof loot.players)[number]) => p.name ?? 'unknown player';
  return (
    <details className="group mt-1">
      <summary className="flex w-fit cursor-pointer list-none items-center gap-1 py-1 font-semibold text-ink-2 hover:text-ink [&::-webkit-details-marker]:hidden">
        Loot screenshots ({sent.length}/{sent.length + missing.length}){!loot.open && ' · closed'}
        <ChevronIcon className="h-4 w-4 transition-transform duration-(--dur-micro) group-open:rotate-180" />
      </summary>
      <div className="flex flex-wrap gap-x-8 gap-y-2 pb-1">
        {missing.length > 0 && (
          <div>
            <p className="text-muted">Missing</p>
            <ul aria-label="Missing screenshots">
              {missing.map((p) => (
                <li key={p.discord_user_id}>
                  {name(p)}
                  {p.dm_failed ? <span className="text-muted"> (reminder DM not delivered)</span> : p.reminded && <span className="text-muted"> (reminded)</span>}
                </li>
              ))}
            </ul>
          </div>
        )}
        {sent.length > 0 && (
          <div>
            <p className="text-muted">Sent</p>
            <ul aria-label="Sent screenshots">
              {sent.map((p) => (
                <li key={p.discord_user_id}>
                  {p.message_url ? (
                    <a className="underline" href={p.message_url} target="_blank" rel="noreferrer">
                      {name(p)}
                    </a>
                  ) : (
                    name(p)
                  )}
                </li>
              ))}
            </ul>
          </div>
        )}
        {others.length > 0 && (
          <div>
            <p className="text-muted">No screenshot needed</p>
            <ul aria-label="No screenshot needed">
              {others.map(({ p, why }) => (
                <li key={p.discord_user_id}>
                  {name(p)} <span className="text-muted">({why})</span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </details>
  );
}

/** Every past report of Wardens or of Nemesis bosses, newest first, by world, monster, reporter and dates. */
export default function HistoryPage({ kind = 'warden' }: { kind?: AlertKind }) {
  const isBoss = kind === 'boss';
  const worlds = useAsync(endpoints.worlds, []);
  const monsters = useAsync<(Monster | Boss)[]>(isBoss ? endpoints.bosses : endpoints.monsters, []);
  const reporters = useAsync(isBoss ? endpoints.bossReporters : endpoints.reporters, []);
  const [world, setWorld] = useState('');
  const [monster, setMonster] = useState<Monster | Boss | null>(null);
  const [reporterId, setReporterId] = useState<number | null>(null);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const range = dayWindow(from, to);
  const today = dayString(new Date());
  const filtered = monster !== null || reporterId !== null || from !== '' || to !== '';
  const [entries, setEntries] = useState<HistoryEntry[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<Error | null>(null);
  // A filter changed while a page was loading: only the newest request may fill the list.
  const latest = useRef(0);

  async function load(before?: string) {
    const request = ++latest.current;
    if (!range) {
      setEntries([]);
      setNext(null);
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const page = await (isBoss ? endpoints.bossHistory : endpoints.history)({ serverName: world || undefined, monsterId: monster?.id, reporterId: reporterId ?? undefined, ...range, before });
      if (request !== latest.current) return;
      setEntries((current) => (before ? [...current, ...page.warden_spawns] : page.warden_spawns));
      setNext(page.next_before);
    } catch (err) {
      if (request === latest.current) setError(err as Error);
    } finally {
      if (request === latest.current) setLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, [world, monster?.id, reporterId, from, to]);

  function clearFilters() {
    setMonster(null);
    setReporterId(null);
    setFrom('');
    setTo('');
  }

  const reporterLabel = reporterId === null ? null : (reporters.data ?? []).find((r) => r.id === reporterId)?.name;

  if (needsBossRole(error)) {
    return (
      <>
        <PageHead title="Nemesis history" lead="Every Nemesis boss reported, newest first." />
        <BossRoleNeeded />
      </>
    );
  }

  return (
    <>
      <PageHead
        title={isBoss ? 'Nemesis history' : 'History'}
        lead={isBoss ? 'Every Nemesis boss reported, newest first.' : 'Every Warden reported, newest first.'}
        aside={
          <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row">
            <label className="sm:w-40">
              <span className="sr-only">World</span>
              <select className="input" value={world} onChange={(e) => setWorld(e.target.value)}>
                <option value="">All worlds</option>
                {(worlds.data ?? []).map((w) => (
                  <option key={w} value={w}>
                    {w}
                  </option>
                ))}
              </select>
            </label>
            <div className="sm:w-64" aria-label={isBoss ? 'Boss' : 'Monster'}>
              <MonsterCombobox monsters={monsters.data ?? []} value={monster} onChange={setMonster} placeholder={isBoss ? 'Start typing, e.g. Dracola…' : undefined} />
            </div>
          </div>
        }
      />

      <form className="mb-4 flex flex-wrap items-end gap-3" aria-label="Filter reports" onSubmit={(e) => e.preventDefault()}>
        <label className="w-full text-sm sm:w-64">
          <span className="mb-1 block text-muted">Reported by</span>
          <select className="input" value={reporterId ?? ''} onChange={(e) => setReporterId(e.target.value === '' ? null : Number(e.target.value))}>
            <option value="">Everyone</option>
            {(reporters.data ?? []).map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
          </select>
        </label>
        <label className="text-sm">
          <span className="mb-1 block text-muted">From</span>
          <input type="date" className="input" value={from} max={to || today} onChange={(e) => setFrom(e.target.value)} />
        </label>
        <label className="text-sm">
          <span className="mb-1 block text-muted">To</span>
          <input type="date" className="input" value={to} min={from || undefined} max={today} onChange={(e) => setTo(e.target.value)} />
        </label>
        {filtered && (
          <button type="button" className="btn-quiet" onClick={clearFilters}>
            Clear filters
          </button>
        )}
      </form>

      {!range && <p className="mb-4 text-sm text-hp">Pick a start date on or before the end date.</p>}

      {error && <p className="panel mb-4 p-4 text-hp">{error.message}</p>}

      {!loading && !error && entries.length === 0 ? (
        <p className="border-3 border-dashed border-rule px-4 py-6 text-sm text-muted">
          No reports{world ? ` on ${world}` : ''}
          {monster ? ` of ${monster.name}` : ''}
          {reporterLabel ? ` by ${reporterLabel}` : ''}
          {from || to ? ' in these dates' : ' yet'}.
        </p>
      ) : (
        <ol className={`panel divide-y-2 divide-rule transition-opacity duration-(--dur-short) ${loading ? 'opacity-60' : ''}`}>
          {entries.map((entry) => (
            <li key={entry.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3 text-sm">
              <time dateTime={entry.created_at} className="w-36 shrink-0 text-muted tabular-nums">
                {timeFormat.format(new Date(entry.created_at))}
              </time>
              <MonsterImage src={entry.monster.image_url ?? null} className="h-10 w-10" />
              <div className="min-w-0 flex-1">
                <strong>{entry.monster.name}</strong> <span className="text-muted">{entry.server_name}</span>
                <span className="block truncate text-ink-2">
                  {entry.city ? `${entry.city}, ` : ''}
                  {entry.location_description}
                </span>
                <span className="block text-muted">
                  Reported by <span className="font-semibold text-ink">{playerName(entry.reported_by)}</span>
                  {entry.responded > 0 && ` · ${entry.responded} ${entry.responded === 1 ? 'player' : 'players'} went`}
                </span>
                <Players entry={entry} />
                {entry.loot && <Loot loot={entry.loot} />}
              </div>
              <div className="ml-auto flex flex-wrap items-center justify-end gap-x-3 gap-y-1">
                {entry.loot && <RemindLoot spawnId={entry.id} loot={entry.loot} />}
                <span className={`shrink-0 border-2 px-1.5 text-xs ${STATUS[entry.status].className}`}>{STATUS[entry.status].label}</span>
              </div>
            </li>
          ))}
        </ol>
      )}

      {next && (
        <div className="mt-4 flex justify-center">
          <button type="button" className="btn-quiet" disabled={loading} onClick={() => load(next)}>
            {loading ? 'Loading…' : 'Show older'}
          </button>
        </div>
      )}
    </>
  );
}
