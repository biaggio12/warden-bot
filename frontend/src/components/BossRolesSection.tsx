import { useState } from 'react';
import { endpoints } from '../api/endpoints';
import type { BossRoleSettings } from '../api/types';
import { useAsync } from '../lib/useAsync';
import { useToast } from './Toast';

/**
 * Admins: which role of each Discord server opens the boss channels of a world. Only such a
 * role can be taken from a player who owes a loot screenshot.
 */
export default function BossRolesSection({ onChange }: { onChange?: () => void }) {
  const toast = useToast();
  const settings = useAsync(endpoints.admin.bossRoles, []);
  const [busy, setBusy] = useState(false);
  const data = settings.data;

  async function save(server: BossRoleSettings['servers'][number], world: string, roleId: string | null) {
    setBusy(true);
    try {
      settings.setData(await endpoints.admin.setBossRole(server.id, world, roleId));
      const role = server.roles.find((r) => r.id === roleId);
      toast(role ? `The boss role of ${world} on ${server.name} is now ${role.name}.` : `${world} on ${server.name} has no boss role now.`, 'success');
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
          Pick the role that lets players see each world&apos;s boss channels. Under Missing loot screenshots you can then take it from a player who owes a
          screenshot; the bot gives it back once they add it. Worlds without a role are left alone.
        </p>
        <button type="button" className="btn" disabled={settings.loading || busy} onClick={settings.reload}>
          {settings.loading && data ? 'Reading Discord…' : 'Reload roles'}
        </button>
      </div>
      {settings.error && <p className="panel p-4 text-hp">{settings.error.message}</p>}
      {settings.loading && !data && <p className="text-muted">Reading the bot&apos;s Discord servers…</p>}
      {data && !data.enabled && <p className="panel p-4 text-sm text-muted">Set DISCORD_TOKEN for the backend to list the bot&apos;s Discord servers here.</p>}
      {data?.enabled && data.servers.length === 0 && <p className="panel p-4 text-sm text-muted">The bot is not on any Discord server yet.</p>}
      {data?.servers.map((server) => (
        <ServerRoles key={server.id} server={server} settings={data} busy={busy} onSet={(world, roleId) => void save(server, world, roleId)} />
      ))}
    </div>
  );
}

type ServerProps = {
  server: BossRoleSettings['servers'][number];
  settings: BossRoleSettings;
  busy: boolean;
  onSet: (world: string, roleId: string | null) => void;
};

/** One server: a row per world that has a role, and a row to add one. */
function ServerRoles({ server, settings, busy, onSet }: ServerProps) {
  const [newWorld, setNewWorld] = useState('');
  const [newRole, setNewRole] = useState('');
  const chosen = settings.assignments.filter((a) => a.guild_id === server.id);
  const others = settings.worlds.filter((world) => !chosen.some((a) => a.server_name === world));

  return (
    <div className="panel" role="group" aria-label={`Boss roles on ${server.name}`}>
      <h3 className="border-b-3 border-outline px-5 py-3">{server.name}</h3>
      {!server.can_manage && (
        <p className="px-5 py-3 text-sm text-hp">The bot cannot change roles here. Give its role the Manage Roles permission on Discord, then reload.</p>
      )}
      {chosen.length === 0 && <p className="px-5 py-4 text-sm text-muted">No world has a boss role on this server yet.</p>}
      <ul>
        {chosen.map(({ server_name: world, role_id }) => {
          const role = server.roles.find((r) => r.id === role_id);
          return (
            <li key={world} className="grid items-center gap-2 border-b-2 border-rule px-5 py-3 sm:grid-cols-[10rem_minmax(0,1fr)]">
              <span className="font-semibold">{world}</span>
              <div className="min-w-0">
                <RoleSelect
                  label={`Boss role for ${world} on ${server.name}`}
                  empty={role ? 'No role' : 'Pick a role…'}
                  roles={server.roles}
                  value={role ? role_id : ''}
                  disabled={busy}
                  onChange={(value) => onSet(world, value || null)}
                />
                {!role && <p className="mt-1 text-sm text-hp">The chosen role no longer exists.</p>}
                {role && server.can_manage && !role.assignable && (
                  <p className="mt-1 text-sm text-hp">The bot cannot take this role: on Discord, move the bot&apos;s own role above it.</p>
                )}
              </div>
            </li>
          );
        })}
      </ul>
      {others.length > 0 && (
        <form
          className="grid gap-2 px-5 py-4 sm:grid-cols-[10rem_minmax(0,1fr)_auto]"
          onSubmit={(event) => {
            event.preventDefault();
            if (!newWorld || !newRole) return;
            onSet(newWorld, newRole);
            setNewWorld('');
            setNewRole('');
          }}
        >
          <label>
            <span className="sr-only">World to add on {server.name}</span>
            <select className="input" value={newWorld} onChange={(e) => setNewWorld(e.target.value)} disabled={busy}>
              <option value="">Add a world…</option>
              {others.map((world) => (
                <option key={world} value={world}>
                  {world}
                </option>
              ))}
            </select>
          </label>
          <RoleSelect
            label={`Boss role for the new world on ${server.name}`}
            empty="Pick a role…"
            roles={server.roles}
            value={newRole}
            disabled={busy || !newWorld}
            onChange={setNewRole}
          />
          <button type="submit" className="btn-primary" disabled={busy || !newWorld || !newRole}>
            Add
          </button>
        </form>
      )}
    </div>
  );
}

type SelectProps = {
  label: string;
  /** Text of the empty option. */
  empty: string;
  roles: BossRoleSettings['servers'][number]['roles'];
  value: string;
  disabled: boolean;
  onChange: (value: string) => void;
};

/** The server's roles, highest first; those the bot cannot touch are greyed out. */
function RoleSelect({ label, empty, roles, value, disabled, onChange }: SelectProps) {
  return (
    <label className="block min-w-0">
      <span className="sr-only">{label}</span>
      <select className="input" value={value} onChange={(e) => onChange(e.target.value)} disabled={disabled}>
        <option value="">{empty}</option>
        {roles.map((role) => (
          <option key={role.id} value={role.id} disabled={!role.assignable}>
            {role.name}
            {role.assignable ? '' : ' (out of the bot’s reach)'}
          </option>
        ))}
      </select>
    </label>
  );
}
