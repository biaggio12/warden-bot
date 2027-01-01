import { sentryEnabled } from './instrument.js';
import * as Sentry from '@sentry/node';
import { Client, Events, GatewayIntentBits, REST, Routes } from 'discord.js';
import { ELEMENTS, ELEMENT_EMOJI_NAMES, setElementEmojis } from './monsterStats.js';
import { AlertChannels } from './alertChannels.js';
import { AlertPresence } from './alertPresence.js';
import { ApiClient } from './api.js';
import { BossButtons } from './bossButtons.js';
import { BossMentions } from './bossMentions.js';
import { BossNotifier } from './bossNotifier.js';
import { loadConfig, type Config } from './config.js';
import { EventConsumer } from './consumer.js';
import { DailySummary, summaryWindows } from './dailySummary.js';
import { DuelAnnouncer } from './duels.js';
import { startHealthServer } from './health.js';
import { InteractionHandler, commands } from './interactions.js';
import { LootDesk } from './loot.js';
import { MaintenanceCommand, buildBackOnlineMessage, buildMaintenanceMessage, noticeFromEvent } from './maintenance.js';
import { CachedList, MonsterCatalog } from './monsterCatalog.js';
import { Notifier } from './notifier.js';
import { PlayerNames } from './playerNames.js';
import { Watchdog } from './watchdog.js';

async function registerCommands(config: Config, applicationId: string): Promise<void> {
  const rest = new REST().setToken(config.discordToken!);
  const route = config.guildId
    ? Routes.applicationGuildCommands(applicationId, config.guildId)
    : Routes.applicationCommands(applicationId);
  await rest.put(route, { body: commands });
  console.info(`[discord] Registered ${commands.length} slash command(s) ${config.guildId ? `in guild ${config.guildId}` : 'globally'}`);
}

async function main(): Promise<void> {
  const config = loadConfig();
  console.info(`[sentry] ${sentryEnabled ? 'Errors and logs are sent to Sentry' : 'Disabled (SENTRY_DSN is empty)'}`);
  const api = new ApiClient(config.apiBaseUrl, config.botApiToken);
  const catalog = new MonsterCatalog(api);

  let client: Client | null = null;
  if (config.discordToken) {
    // Big screenshots take longer to upload than the default 15 s, after which they would be sent again.
    client = new Client({ intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages], rest: { timeout: 60_000 } });
  } else {
    console.warn('[discord] DISCORD_TOKEN is empty - running in dry-run mode (events are only logged)');
  }

  const names = new PlayerNames(api, client);
  const presence = new AlertPresence(
    {
      load: (spawnId, messageId) => api.getPresence(spawnId, messageId),
      save: (spawnId, messageId, lists) => api.savePresence(spawnId, messageId, lists),
    },
    names,
  );
  const channels = new AlertChannels(() => api.getAlertChannels(), config.channelPrefix);
  const notifier = new Notifier(client, api, catalog, {
    channelPrefix: config.channelPrefix,
    channels,
    directMessages: config.directMessages,
    deleteExpired: config.deleteExpired,
    pingCleanupMs: config.pingCleanupMs,
    frontendUrl: config.frontendUrl,
    pingRoleIds: config.pingRoleIds,
    presence,
    names,
  });
  console.info(
    `[notify] DMs ${config.directMessages ? 'enabled' : 'disabled'}; expired alerts are ${config.deleteExpired ? 'deleted' : 'kept with disabled buttons'}`,
  );

  // Bosses have their own channels and [OMW] lists.
  const bossPresence = new AlertPresence(
    {
      load: (spawnId, messageId) => api.getBossPresence(spawnId, messageId),
      save: (spawnId, messageId, lists) => {
        // Whoever clicked since the start is in the cache; the backend keeps the names it already has.
        const known = [...lists.onMyWay, ...lists.onSite].flatMap((id) => client?.users.cache.get(id) ?? []);
        return api.saveBossPresence(spawnId, messageId, lists, Object.fromEntries(known.map((user) => [user.id, user.displayName])));
      },
    },
    names,
  );
  const bossChannels = new AlertChannels(() => api.getBossChannels(), config.bossChannelPrefix);
  const bossNotifier = new BossNotifier(client, {
    channels: bossChannels,
    fallbackRoleIds: config.bossRoleIds,
    deleteExpired: config.deleteExpired,
    presence: bossPresence,
    names,
  });

  let loot: LootDesk | null = null;
  if (client) {
    const maintenance = new MaintenanceCommand(config.adminDiscordIds, (message) => notifier.broadcast(message, 'maintenance'));
    const bossButtons = new BossButtons(api, bossPresence);
    const bossMentions = new BossMentions(api, catalog, new CachedList(() => api.getBosses(), 'bosses'), bossChannels, config.frontendUrl);
    loot = new LootDesk(client, api, new AlertChannels(() => api.getLootChannels(), config.lootChannelPrefix));
    const interactions = new InteractionHandler(api, catalog, config.frontendUrl, config.channelPrefix, presence, channels, maintenance, bossButtons, loot);
    if (config.adminDiscordIds.length === 0) {
      console.warn('[maintenance] ADMIN_DISCORD_IDS is empty: nobody can use /maintenance');
    }

    client.once(Events.ClientReady, (ready) => {
      console.info(`[discord] Logged in as ${ready.user.tag} in ${ready.guilds.cache.size} guild(s)`);
      registerCommands(config, config.applicationId ?? ready.user.id).catch((error) =>
        console.error('[discord] Slash command registration failed:', error),
      );
      notifier.sweepChannels().catch((error) => console.error('[sweep] Failed:', error));
      bossNotifier.sweepChannels().catch((error) => console.error('[boss] Sweep failed:', error));
      loadElementEmojis(ready).catch((error) => console.error('[emojis] Failed:', error));
    });
    client.on(Events.InteractionCreate, (interaction) => void interactions.handle(interaction));
    client.on(Events.MessageCreate, (message) => {
      bossMentions.handle(message).catch((error) => console.error('[boss] Mention failed:', error));
    });
    client.on(Events.Error, (error) => {
      console.error('[discord] Client error:', error);
      Sentry.captureException(error);
    });
  }

  const duels = new DuelAnnouncer(client);
  const consumer = new EventConsumer(config.amqpUrl, async (event) => {
    if (event.event === 'duel.finished') {
      await duels.onFinished(event.data);
    } else if (event.event === 'duel.expired') {
      await duels.onExpired(event.data);
    } else if (event.event === 'boss.spawned') {
      await bossNotifier.onSpawned(event.data);
    } else if (event.event === 'boss.killed') {
      await bossNotifier.onKilled(event.data);
    } else if (event.event === 'boss.expired') {
      await bossNotifier.onExpired(event.data);
    } else if (event.event === 'boss.deleted') {
      await bossNotifier.onDeleted(event.data);
    } else if (event.event === 'boss.loot_reminder') {
      await loot?.onReminder(event.data);
    } else if (event.event === 'boss.role_changed') {
      await loot?.onRoleChanged(event.data);
    } else if (event.event === 'warden.spawned') {
      await notifier.onSpawned(event.data);
    } else if (event.event === 'warden.killed') {
      await notifier.onKilled(event.data);
    } else if (event.event === 'warden.deleted') {
      await notifier.onDeleted(event.data);
    } else if (event.event === 'bot.maintenance') {
      const notice = noticeFromEvent(event);
      if (!notice) {
        console.info(`[maintenance] Skipped the notice from ${event.data.requested_by} sent at ${event.occurred_at}: too old`);
        return;
      }
      const posted = await notifier.broadcast(buildMaintenanceMessage(notice), 'maintenance');
      console.info(`[maintenance] Notice from ${event.data.requested_by} (website) posted in ${posted} channel(s)`);
    } else if (event.event === 'bot.back_online') {
      // Never stale: sent while the bot was still down, it is right once the bot is back.
      const posted = await notifier.broadcast(buildBackOnlineMessage(event.data.note), 'maintenance');
      console.info(`[maintenance] "Bot is back" notice from ${event.data.requested_by} (website) posted in ${posted} channel(s)`);
    } else {
      await notifier.onExpired(event.data);
    }
  });

  const health = startHealthServer(config.healthPort, () => ({
    amqp: consumer.connected,
    discord: client ? client.isReady() : null,
  }));

  if (client) {
    await client.login(config.discordToken!);
  }
  await consumer.start();

  const watchdog = new Watchdog(
    () => consumer.connected && (client ? client.isReady() : true),
    (downForMs) => {
      const message = `[watchdog] Cut off from ${consumer.connected ? 'Discord' : 'RabbitMQ'} for ${Math.round(downForMs / 60_000)} min, restarting`;
      console.error(message);
      Sentry.captureMessage(message, 'fatal');
      void Sentry.close(2000).finally(() => process.exit(1));
    },
  );
  watchdog.start();

  const summaryTime = config.summaryTime;
  const summary = summaryTime
    ? new DailySummary(summaryTime, config.summaryTimeZone, async (until) => {
        const windows = summaryWindows(until, summaryTime, config.summaryTimeZone, { weekly: config.summaryWeekly, monthly: config.summaryMonthly });
        let failure: unknown = null;
        // One failing (say the monthly) does not stop the others.
        for (const { since, heading } of windows) {
          try {
            await notifier.postSummary(await api.getSummary(since, until), heading);
          } catch (error) {
            failure = error;
          }
        }
        // The first window is the last day.
        await loot?.reportLate(config.adminDiscordIds, windows[0]!.since, until, config.frontendUrl).catch((error) => {
          failure ??= error;
        });
        if (failure) throw failure;
      })
    : null;
  summary?.start();
  console.info(
    summaryTime
      ? `[summary] Daily at ${summaryTime.map((n) => String(n).padStart(2, '0')).join(':')} ${config.summaryTimeZone}` +
          `${config.summaryWeekly ? ', weekly on Mondays' : ''}${config.summaryMonthly ? ', monthly on the 1st' : ''}`
      : '[summary] Disabled (DISCORD_SUMMARY_TIME=off)',
  );

  const shutdown = async (signal: string): Promise<void> => {
    console.info(`[bot] ${signal} received, shutting down`);
    watchdog.stop();
    summary?.stop();
    notifier.dispose();
    bossNotifier.dispose();
    health.close();
    await consumer.stop();
    await client?.destroy();
    await Sentry.close(2000);
    process.exit(0);
  };
  process.once('SIGINT', () => void shutdown('SIGINT'));
  process.once('SIGTERM', () => void shutdown('SIGTERM'));
}

main().catch(async (error) => {
  console.error('[bot] Fatal error:', error);
  Sentry.captureException(error);
  await Sentry.close(2000);
  process.exit(1);
});

/**
 * Element emojis for the alerts' Sensitivities line: the bot's own application emojis first, then
 * those of the servers it is in. Any it cannot find show as text (":fire: 110%").
 */
async function loadElementEmojis(ready: Client<true>): Promise<void> {
  const own = await ready.application.emojis.fetch().catch(() => null);
  const found = setElementEmojis([...(own?.values() ?? []), ...ready.emojis.cache.values()]);
  const missing = ELEMENTS.filter((element) => !found[element]).map((element) => `:${ELEMENT_EMOJI_NAMES[element]}:`);
  console.info(`[emojis] Element emojis: ${Object.keys(found).length}/${ELEMENTS.length}${missing.length ? `, missing ${missing.join(' ')}` : ''}`);
}
