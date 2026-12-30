/** Shown in place of the bosses to players without a role that opens them. */
export default function BossRoleNeeded() {
  return (
    <div className="border-3 border-dashed border-rule px-4 py-6 text-sm text-muted">
      <p className="font-semibold text-ink">You need a Nemesis role to see this</p>
      <p className="mt-1">Active bosses, their history and stats are only for players with the right role on Discord. Ask an admin for it.</p>
      <p className="mt-1">Just got the role? It can take a minute to show here.</p>
    </div>
  );
}
