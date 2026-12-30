import { useState } from 'react';
import { endpoints } from '../api/endpoints';
import type { BossRoleSettings } from '../api/types';
import { useAsync } from '../lib/useAsync';
import { XIcon } from './Icons';
import { useToast } from './Toast';

type Server = BossRoleSettings['servers'][number];

/** Admins: which Discord roles show the active bosses, their history and stats on the website. */
export default function BossAccessSection({ onChange }: { onChange?: () => void }) {
  const toast = useToast();
  const settings = useAsync(endpoints.admin.bossRoles, []);
  const [busy, setBusy] = useState(false);
  const data = settings.data;

  async function save(server: Server, roleIds: string[], message: string) {
    setBusy(true);
    try {
      settings.setData(await endpoints.admin.setBossViewRoles(server.id, roleIds));
      toast(message, 'success');
      onChange?.();
    } catch (err) {
      toast((err as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <p className="max-w-prose text-sm text-muted">
          Only players with one of these roles see the active bosses, the Nemesis history and stats on this website. Any one role is enough, and it opens the
          bosses of every world. Everyone can still report a boss. Admins and moderators always see them.
        </p>
        <button type="button" className="btn" disabled={settings.loading || busy} onClick={settings.reload}>
          {settings.loading && data ? 'Reading Discord…' : 'Reload roles'}
        </button>
      </div>
      {settings.error && <p className="panel p-4 text-hp">{settings.error.message}</p>}
      {settings.loading && !data && <p className="text-muted">Reading the bot&apos;s Discord servers…</p>}
      {data && !data.enabled && <p className="panel p-4 text-sm text-muted">Set DISCORD_TOKEN for the backend to list the bot&apos;s Discord servers here.</p>}
      {data?.enabled && data.servers.length === 0 && <p className="panel p-4 text-sm text-muted">The bot is not on any Discord server yet.</p>}
      {data?.enabled && data.view_roles.length === 0 && (
        <p className="panel p-4 text-sm text-hp">No role is chosen, so only admins and moderators see the bosses now.</p>
      )}
      {data?.servers.map((server) => (
        <ServerAccess
          key={server.id}
          server={server}
          chosen={data.view_roles.filter((r) => r.guild_id === server.id).map((r) => r.role_id)}
          busy={busy}
          onSave={(roleIds, message) => void save(server, roleIds, message)}
        />
      ))}
    </div>
  );
}

type ServerProps = { server: Server; chosen: string[]; busy: boolean; onSave: (roleIds: string[], message: string) => void };

/** One server: its chosen roles, and a list to add another. */
function ServerAccess({ server, chosen, busy, onSave }: ServerProps) {
  const [picked, setPicked] = useState('');
  const others = server.roles.filter((role) => !chosen.includes(role.id));
  const role = others.find((r) => r.id === picked);

  return (
    <div className="panel" role="group" aria-label={`Who sees the bosses on ${server.name}`}>
      <h3 className="border-b-3 border-outline px-5 py-3">{server.name}</h3>
      {chosen.length === 0 ? (
        <p className="px-5 py-4 text-sm text-muted">No role of this server opens the bosses yet.</p>
      ) : (
        <ul>
          {chosen.map((id) => {
            const name = server.roles.find((r) => r.id === id)?.name;
            return (
              <li key={id} className="flex items-center justify-between gap-3 border-b-2 border-rule px-5 py-2">
                <span className={`min-w-0 truncate font-semibold ${name ? '' : 'text-hp'}`}>{name ?? 'Role deleted on Discord'}</span>
                <button
                  type="button"
                  className="btn-quiet min-w-10 justify-center"
                  aria-label={`Remove ${name ?? 'the deleted role'}`}
                  disabled={busy}
                  onClick={() =>
                    onSave(
                      chosen.filter((other) => other !== id),
                      `${name ?? 'The deleted role'} no longer opens the bosses.`,
                    )
                  }
                >
                  <XIcon />
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {others.length > 0 && (
        <form
          className="grid gap-2 px-5 py-4 sm:grid-cols-[minmax(0,1fr)_auto]"
          onSubmit={(event) => {
            event.preventDefault();
            if (!role) return;
            onSave([...chosen, role.id], `Players with ${role.name} now see the bosses.`);
            setPicked('');
          }}
        >
          <label className="block min-w-0">
            <span className="sr-only">Role to add on {server.name}</span>
            <select className="input" value={role ? picked : ''} onChange={(e) => setPicked(e.target.value)} disabled={busy}>
              <option value="">Add a role…</option>
              {others.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </select>
          </label>
          <button type="submit" className="btn-primary" disabled={busy || !role}>
            Add
          </button>
        </form>
      )}
    </div>
  );
}
