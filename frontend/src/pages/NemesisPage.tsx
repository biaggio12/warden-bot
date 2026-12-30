import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ApiError, needsBossRole } from '../api/client';
import { endpoints } from '../api/endpoints';
import type { Boss, BossSpawn } from '../api/types';
import BossRoleNeeded from '../components/BossRoleNeeded';
import DiscordLinkSteps from '../components/DiscordLinkSteps';
import { XIcon } from '../components/Icons';
import MonsterCombobox from '../components/MonsterCombobox';
import MonsterImage from '../components/MonsterImage';
import { EmptyState, PageHead } from '../components/PageHead';
import SegmentBar from '../components/SegmentBar';
import { useToast } from '../components/Toast';
import { homeWorld } from '../lib/homeWorld';
import { formatRemaining } from '../lib/time';
import { useAsync } from '../lib/useAsync';
import { Field, reporterName } from './ReportPage';

const LOCATION_MAX = 255;
const INFO_MAX = 500;

/** Report a Nemesis boss: the alert pings the boss's Discord role in its own channel and earns no points. */
export default function NemesisPage() {
  const toast = useToast();
  const characters = useAsync(endpoints.characters, []);
  const me = useAsync(endpoints.me, []);
  const bosses = useAsync(endpoints.bosses, []);
  const server = homeWorld(characters.data ?? []);
  const spawns = useAsync(() => (server ? endpoints.activeBosses(server) : Promise.resolve([])), [server]);
  const guilds = useAsync(() => (server ? endpoints.discordGuilds(server, 'boss').catch(() => []) : Promise.resolve([])), [server]);

  const [boss, setBoss] = useState<Boss | null>(null);
  const [location, setLocation] = useState('');
  const [info, setInfo] = useState('');
  const [guildId, setGuildId] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [duplicate, setDuplicate] = useState<BossSpawn | null>(null);
  /** The boss's spots are on screen to pick from. */
  const [choosing, setChoosing] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [formKey, setFormKey] = useState(0);

  /** The player may report, but not see what others reported. */
  const locked = needsBossRole(spawns.error);

  useEffect(() => {
    const interval = setInterval(spawns.reload, 30_000);
    return () => clearInterval(interval);
  }, [spawns.reload]);

  const isValid = !!server && !!boss;

  /** `spot`: the place picked in the dialog, null for "not sure"; undefined before it was asked. */
  async function submit(event: FormEvent | null, confirmed = false, spot?: string | null) {
    event?.preventDefault();
    if (!isValid) return;
    // A second report pings the whole role again, so it is asked about first.
    const active = (spawns.data ?? []).find((s) => s.boss.id === boss.id && new Date(s.expires_at).getTime() > Date.now());
    if (active && !confirmed) {
      setDuplicate(active);
      return;
    }
    setDuplicate(null);
    if (!location.trim() && spot === undefined && boss.spots.length > 1) {
      setChoosing(true);
      return;
    }
    setChoosing(false);
    setErrors({});
    setSubmitting(true);
    try {
      await endpoints.reportBoss({
        boss_id: boss.id,
        server_name: server,
        location_description: location.trim() || (spot ?? null),
        additional_info: info.trim() || null,
        discord_guild_id: guilds.data?.some((g) => g.id === guildId) ? guildId : null,
      });
      toast(`${boss.name} reported.`, 'success');
      setBoss(null);
      setLocation('');
      setInfo('');
      setFormKey((k) => k + 1);
      spawns.reload();
    } catch (err) {
      if (err instanceof ApiError && err.problem?.violations) setErrors(err.fieldErrors);
      else toast((err as Error).message, 'error');
    } finally {
      setSubmitting(false);
    }
  }

  if (characters.data?.length === 0) {
    return <EmptyState title="Add a character to report bosses" text="Reports go to the world your characters play on." href="#characters" action="Go to characters" />;
  }

  if (me.data && !me.data.discord_linked) {
    return (
      <div className="panel max-w-xl">
        <div className="border-b-3 border-outline bg-discord px-6 py-5 text-discord-ink">
          <h1>Link Discord to report bosses</h1>
        </div>
        <div className="space-y-5 p-6">
          <p className="text-muted">Alerts go to the Discord servers you are on, so the bot needs to know your Discord account.</p>
          <DiscordLinkSteps onCheck={me.reload} />
        </div>
      </div>
    );
  }

  return (
    <>
      {choosing && boss && <SpotDialog boss={boss} onPick={(spot) => submit(null, true, spot)} onClose={() => setChoosing(false)} />}
      <PageHead title="Report a Nemesis boss" lead="The alert pings the Discord role named after the boss. Boss reports earn no points." />

      <div className="grid items-start gap-x-10 gap-y-10 lg:grid-cols-[minmax(0,1fr)_24rem]">
        <form key={formKey} onSubmit={submit} noValidate className="panel space-y-6 p-5 sm:p-7">
          <Field label="Boss" error={errors.boss_id ?? null}>
            <MonsterCombobox
              monsters={bosses.data ?? []}
              value={boss}
              placeholder="Start typing, e.g. Ferumbras…"
              invalid={!!errors.boss_id}
              onChange={(b) => {
                setBoss(b);
                setDuplicate(null);
              }}
            />
          </Field>

          <Field label="Location (optional)" error={errors.location_description ?? null} hint={`${location.trim().length}/${LOCATION_MAX}`}>
            <input
              className="input"
              aria-label="Location"
              placeholder={boss?.spots.length === 1 ? boss.spots[0] : 'Only if it is not at its usual spot'}
              value={location}
              maxLength={LOCATION_MAX}
              onChange={(e) => setLocation(e.target.value)}
            />
            {boss && !location.trim() && boss.spots.length > 0 && (
              <p className="text-sm text-muted">
                {boss.spots.length === 1 ? `Usual spot: ${boss.spots[0]}.` : `Appears in ${boss.spots.length} places. You will pick one after clicking Report.`}
              </p>
            )}
          </Field>

          <Field label="Additional info (optional)" error={errors.additional_info ?? null} hint={`${info.trim().length}/${INFO_MAX}`}>
            <textarea
              className="input min-h-24 resize-y"
              aria-label="Additional info"
              placeholder="e.g. how many players are there, who leads, when you start"
              rows={3}
              value={info}
              maxLength={INFO_MAX}
              onChange={(e) => setInfo(e.target.value)}
            />
          </Field>

          {(guilds.data?.length ?? 0) > 1 && (
            <Field label="Send to Discord" error={errors.discord_guild_id ?? null}>
              <select className="input max-w-md" aria-label="Discord server" value={guildId} onChange={(e) => setGuildId(e.target.value)}>
                <option value="">All my servers ({guilds.data!.length})</option>
                {guilds.data!.map((g) => (
                  <option key={g.id} value={g.id}>
                    Only {g.name}
                  </option>
                ))}
              </select>
            </Field>
          )}

          {duplicate ? (
            <div className="space-y-3 border-3 border-accent p-4" role="alert">
              <p>
                <strong>{duplicate.boss.name}</strong> is already reported on {duplicate.server_name}
                {duplicate.location ? `: ${duplicate.location}` : ''} (by{' '}
                {reporterName(duplicate)}). Its alert is already out.
              </p>
              <div className="flex flex-wrap justify-end gap-2">
                <button type="button" className="btn-quiet" onClick={() => setDuplicate(null)}>
                  Cancel
                </button>
                <button type="button" className="btn-primary" disabled={submitting} onClick={() => submit(null, true)}>
                  Report it anyway
                </button>
              </div>
            </div>
          ) : (
            <button type="submit" className="btn-primary min-h-12 px-10 text-base" disabled={!isValid || submitting}>
              {submitting ? 'Sending…' : 'Report'}
            </button>
          )}
        </form>

        {locked ? (
          <aside className="lg:sticky lg:top-24">
            <h2 className="mb-4">Bosses on {server}</h2>
            <BossRoleNeeded />
          </aside>
        ) : (
          <ActiveBosses
            server={server}
            spawns={spawns.data ?? []}
            error={spawns.data ? null : spawns.error}
            onClosed={(id) => spawns.setData((list) => list?.filter((s) => s.id !== id) ?? list)}
          />
        )}
      </div>
    </>
  );
}

/** A boss that appears in several places: which one is it at? */
function SpotDialog({ boss, onPick, onClose }: { boss: Boss; onPick: (spot: string | null) => void; onClose: () => void }) {
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => event.key === 'Escape' && closeRef.current();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return (
    <div className="fixed inset-0 z-(--z-modal) flex items-start justify-center overflow-y-auto bg-black/60 px-4 py-10 sm:items-center">
      <div role="dialog" aria-modal="true" aria-labelledby="spot-title" className="panel w-full max-w-lg">
        <div className="flex items-start justify-between gap-4 border-b-3 border-outline px-5 py-4">
          <h2 id="spot-title">Where is {boss.name}?</h2>
          <button type="button" className="btn-quiet min-w-10 justify-center" onClick={onClose} aria-label="Close">
            <XIcon />
          </button>
        </div>
        <div className="flex flex-col gap-2 p-5">
          {boss.spots.map((spot, i) => (
            <button key={spot} type="button" autoFocus={i === 0} className="btn h-auto min-h-11 justify-start py-2 text-left whitespace-normal" onClick={() => onPick(spot)}>
              {spot}
            </button>
          ))}
          <button type="button" className="btn-quiet" onClick={() => onPick(null)}>
            Not sure, list all places
          </button>
        </div>
      </div>
    </div>
  );
}

function ActiveBosses({ server, spawns, error, onClosed }: { server: string; spawns: BossSpawn[]; error: Error | null; onClosed: (id: string) => void }) {
  const toast = useToast();
  const [now, setNow] = useState(Date.now);
  // Closing a report closes it for everyone, so it takes a second click.
  const [confirming, setConfirming] = useState<string | null>(null);
  const [closing, setClosing] = useState(false);
  useEffect(() => {
    const interval = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(interval);
  }, []);

  async function close(spawn: BossSpawn) {
    setClosing(true);
    try {
      await endpoints.killBoss(spawn.id);
      onClosed(spawn.id);
      toast(`${spawn.boss.name} marked as dead. Players on the way were told on Discord.`, 'success');
    } catch (err) {
      toast((err as Error).message, 'error');
    } finally {
      setClosing(false);
      setConfirming(null);
    }
  }

  const visible = spawns.filter((s) => new Date(s.expires_at).getTime() > now);

  return (
    <aside className="lg:sticky lg:top-24">
      <h2 className="mb-4">Bosses on {server || 'your world'}</h2>
      {error ? (
        <p className="panel p-4 text-hp">{error.message}</p>
      ) : visible.length === 0 ? (
        <p className="border-3 border-dashed border-rule px-4 py-6 text-sm text-muted">No active boss reports.</p>
      ) : (
        <ul className="space-y-4">
          {visible.map((spawn) => {
            const start = new Date(spawn.created_at).getTime();
            const end = new Date(spawn.expires_at).getTime();
            return (
              <li key={spawn.id} className="panel p-4">
                <div className="flex gap-3">
                  <span className="flex h-14 w-14 shrink-0 items-center justify-center border-2 border-outline bg-paper">
                    <MonsterImage src={spawn.boss.image_url} className="h-12 w-12" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-baseline justify-between gap-2">
                      <p className="truncate text-lg font-semibold">{spawn.boss.name}</p>
                      <span className="text-lg font-bold tabular-nums">{formatRemaining(spawn.expires_at, now)}</span>
                    </div>
                    {spawn.location && <p className="mt-0.5 text-sm text-muted">{spawn.location}</p>}
                    <p className="mt-1 text-sm text-muted">
                      Reported by <span className="font-semibold text-ink">{reporterName(spawn)}</span>
                    </p>
                  </div>
                </div>
                <SegmentBar value={Math.max(0, Math.min(1, (end - now) / (end - start)))} kind="hp" className="mt-3" />
                {spawn.additional_info && <p className="mt-3 border-t-2 border-rule pt-2 text-sm whitespace-pre-line text-ink-2">{spawn.additional_info}</p>}
                <div className="mt-3 flex items-center justify-end gap-2">
                  {confirming === spawn.id ? (
                    <>
                      <span className="mr-auto text-sm text-muted">Dead for everyone?</span>
                      <button type="button" className="btn-quiet" onClick={() => setConfirming(null)} disabled={closing}>
                        Cancel
                      </button>
                      <button type="button" className="btn bg-hp text-hp-ink hover:bg-hp" onClick={() => close(spawn)} disabled={closing}>
                        {closing ? 'Closing…' : "Yes, it's dead"}
                      </button>
                    </>
                  ) : (
                    <button type="button" className="btn-quiet" onClick={() => setConfirming(spawn.id)}>
                      Boss is dead
                    </button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </aside>
  );
}
