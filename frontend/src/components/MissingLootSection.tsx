import { useState } from 'react';
import { endpoints } from '../api/endpoints';
import type { MissingLoot, MissingLootState } from '../api/types';
import { playerName } from '../lib/playerName';
import RemindLoot from './RemindLoot';
import { useToast } from './Toast';

const timeFormat = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

type Props = { state: MissingLootState; onChange: (state: MissingLootState) => void };
/** Runs an action that answers with the new state, telling how it went. */
type Act = (action: () => Promise<MissingLootState>, done: string) => void;

/**
 * Admins: whose loot screenshots are missing a day after they were asked for, whose boss
 * role was taken over it, and how reliable each player has been.
 */
export default function MissingLootSection({ state, onChange }: Props) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const act: Act = (action, done) => {
    setBusy(true);
    action()
      .then(
        (next) => {
          onChange(next);
          toast(done, 'success');
        },
        (err: Error) => toast(err.message, 'error'),
      )
      .finally(() => setBusy(false));
  };

  return (
    <div className="space-y-6">
      <p className="max-w-prose text-sm text-muted">
        Players who have not answered 24 hours after being asked, for the last 7 days. The bot reminds them once by itself. After 48 hours a request is closed
        and you can take the player&apos;s boss role; they get it back once they add the screenshot, or when you excuse them.
      </p>
      {state.reports.length === 0 ? (
        <p className="border-3 border-dashed border-rule px-4 py-6 text-sm text-muted">Nobody is late with a screenshot.</p>
      ) : (
        <ul className="panel divide-y-2 divide-rule" aria-label="Missing loot screenshots">
          {state.reports.map((report) => (
            <ReportRow key={report.id} report={report} state={state} busy={busy} act={act} />
          ))}
        </ul>
      )}

      {state.taken_roles.length > 0 && (
        <div>
          <h3 className="mb-2">Boss role taken</h3>
          <ul className="panel divide-y-2 divide-rule" aria-label="Taken boss roles">
            {state.taken_roles.map((t) => {
              const name = t.name ?? `unknown player (${t.discord_user_id})`;
              return (
                <li key={`${t.guild_id}-${t.server_name}-${t.discord_user_id}`} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-3 text-sm">
                  <div className="min-w-0 flex-1">
                    <p>
                      <strong>{name}</strong> <span className="text-muted">{t.server_name}</span>
                    </p>
                    <p className="text-muted">
                      Since {timeFormat.format(new Date(t.taken_at))} · {t.owed.length > 0 ? `missing: ${t.owed.join(', ')}` : 'nothing missing, on its way back'}
                    </p>
                  </div>
                  <button
                    type="button"
                    className="btn"
                    disabled={busy}
                    aria-label={`Give the boss role back to ${name}`}
                    onClick={() => act(() => endpoints.admin.giveBossRoleBack(t.guild_id, t.server_name, t.discord_user_id), `${name} has the boss role back.`)}
                  >
                    Give back
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {state.players.length > 0 && (
        <div>
          <h3 className="mb-2">Last 30 days</h3>
          <div className="panel overflow-x-auto">
            <table className="w-full text-left text-sm tabular-nums">
              <thead className="border-b-3 border-outline text-muted">
                <tr>
                  <th className="px-5 py-2 font-medium">Player</th>
                  <th className="px-3 py-2 font-medium">Bosses</th>
                  <th className="px-3 py-2 font-medium">Screenshots</th>
                  <th className="px-3 py-2 font-medium">Missed</th>
                </tr>
              </thead>
              <tbody className="divide-y-2 divide-rule">
                {state.players.map((p) => (
                  <tr key={p.discord_user_id}>
                    <td className="px-5 py-2">{p.name ?? `unknown player (${p.discord_user_id})`}</td>
                    <td className="px-3 py-2">{p.bosses}</td>
                    <td className="px-3 py-2">{p.sent}</td>
                    <td className={`px-3 py-2 ${p.missed > 0 ? 'text-hp' : ''}`}>{p.missed}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}

function ReportRow({ report, state, busy, act }: { report: MissingLoot; state: MissingLootState; busy: boolean; act: Act }) {
  const { id, boss, server_name, reported_by, has_role, loot } = report;
  const missing = loot.players.filter((p) => p.status === 'WAITING');
  const sent = loot.players.filter((p) => p.status === 'SENT').length;
  return (
    <li className="px-5 py-3 text-sm">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="min-w-0 flex-1">
          <p>
            <strong>{boss}</strong> <span className="text-muted">{server_name}</span>
          </p>
          <p className="text-muted tabular-nums">
            {sent}/{sent + missing.length} sent · asked {timeFormat.format(new Date(loot.asked_at))} · reported by {playerName(reported_by)}
          </p>
        </div>
        <div className="ml-auto flex flex-wrap items-center justify-end gap-x-3 gap-y-1">
          <RemindLoot spawnId={id} loot={loot} />
          <span className={`shrink-0 border-2 px-1.5 text-xs ${loot.open ? 'border-accent text-accent-text' : 'border-rule text-muted'}`}>{loot.open ? 'Open' : 'Closed'}</span>
        </div>
      </div>
      <ul className="mt-2 divide-y-2 divide-rule border-t-2 border-rule" aria-label={`Missing for ${boss}`}>
        {missing.map((p) => {
          const name = p.name ?? `unknown player (${p.discord_user_id})`;
          const missed = state.players.find((s) => s.discord_user_id === p.discord_user_id);
          const taken = state.taken_roles.some((t) => t.guild_id === loot.guild_id && t.server_name === server_name && t.discord_user_id === p.discord_user_id);
          return (
            <li key={p.discord_user_id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
              <span className="min-w-0 flex-1">
                <strong>{name}</strong>
                {p.dm_failed ? <span className="text-muted"> (reminder DM not delivered)</span> : p.reminded && <span className="text-muted"> (reminded)</span>}
                {missed && missed.missed > 0 && (
                  <span className="text-muted">
                    {' '}
                    · missed {missed.missed} of {missed.bosses} in 30 days
                  </span>
                )}
              </span>
              <button
                type="button"
                className="btn-quiet"
                disabled={busy}
                aria-label={`Excuse ${name}`}
                onClick={() => act(() => endpoints.admin.excuseLoot(id, p.discord_user_id), `${name} is excused.`)}
              >
                Excuse
              </button>
              {taken ? (
                <span className="text-hp">Role taken</span>
              ) : (
                !loot.open &&
                has_role && (
                  <button
                    type="button"
                    className="btn"
                    disabled={busy}
                    aria-label={`Take the boss role of ${name}`}
                    onClick={() => {
                      if (window.confirm(`Take the ${server_name} boss role from ${name}? The bot tells them, and gives it back once the screenshot is there.`)) {
                        act(() => endpoints.admin.takeBossRole(id, p.discord_user_id), `${name} no longer has the ${server_name} boss role.`);
                      }
                    }}
                  >
                    Take role
                  </button>
                )
              )}
            </li>
          );
        })}
      </ul>
      {!loot.open && !has_role && <p className="mt-1 text-muted">Choose the boss role of {server_name} under Discord boss roles to be able to take it.</p>}
    </li>
  );
}
