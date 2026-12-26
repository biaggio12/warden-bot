import type { MissingLoot } from '../api/types';
import { playerName } from '../lib/playerName';
import RemindLoot from './RemindLoot';

const timeFormat = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

/** Admins: the bosses whose loot screenshots were asked for over 24 hours ago, and who still owes one. */
export default function MissingLootSection({ reports }: { reports: MissingLoot[] }) {
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted">
        Players who have not added their loot screenshot 24 hours after being asked, for the last 7 days. Screenshots can be added for 48 hours; after that a
        request is closed.
      </p>
      {reports.length === 0 ? (
        <p className="border-3 border-dashed border-rule px-4 py-6 text-sm text-muted">Nobody is late with a screenshot.</p>
      ) : (
        <ul className="panel divide-y-2 divide-rule" aria-label="Missing loot screenshots">
          {reports.map(({ id, boss, server_name, reported_by, loot }) => {
            const missing = loot.players.filter((p) => p.status === 'WAITING');
            return (
              <li key={id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-3 text-sm">
                <div className="min-w-0 flex-1">
                  <p>
                    <strong>{boss}</strong> <span className="text-muted">{server_name}</span>
                  </p>
                  <p>
                    <span className="text-muted">Missing:</span>{' '}
                    {missing.map((p, i) => (
                      <span key={p.discord_user_id}>
                        {i > 0 && ', '}
                        <strong>{p.name ?? `unknown player (${p.discord_user_id})`}</strong>
                        {p.dm_failed ? <span className="text-muted"> (reminder DM not delivered)</span> : p.reminded && <span className="text-muted"> (reminded)</span>}
                      </span>
                    ))}
                  </p>
                  <p className="text-muted tabular-nums">
                    {loot.players.length - missing.length}/{loot.players.length} sent · asked {timeFormat.format(new Date(loot.asked_at))} · reported by {playerName(reported_by)}
                  </p>
                </div>
                <div className="ml-auto flex flex-wrap items-center justify-end gap-x-3 gap-y-1">
                  <RemindLoot spawnId={id} loot={loot} />
                  <span className={`shrink-0 border-2 px-1.5 text-xs ${loot.open ? 'border-accent text-accent-text' : 'border-rule text-muted'}`}>{loot.open ? 'Open' : 'Closed'}</span>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
