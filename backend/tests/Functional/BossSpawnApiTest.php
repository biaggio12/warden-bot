<?php

namespace App\Tests\Functional;

use App\Entity\AlertChannel;
use App\Entity\Boss;
use App\Entity\BossSpawn;
use App\Entity\WardenSpawn;
use App\Enum\AlertKind;
use App\Enum\WardenSpawnStatus;
use App\Message\BossDeletedEvent;
use App\Message\BossExpiredEvent;
use App\Message\BossKilledEvent;
use App\Message\BossSpawnedEvent;
use App\Message\ExpireBossSpawns;
use App\MessageHandler\ExpireBossSpawnsHandler;
use App\Security\AdminPolicy;

final class BossSpawnApiTest extends ApiTestCase
{
    private const DISCORD_ID = '123456789012345678';
    private const GUILD = '100000000000000001';

    public function testTheMigrationFillsTheDictionary(): void
    {
        $data = $this->requestJson('GET', '/api/v1/bosses');

        self::assertResponseIsSuccessful();
        self::assertCount(94, $data['bosses']);
        self::assertNotContains('World Devourer', array_column($data['bosses'], 'name'), 'quest bosses are left out');
        self::assertContains('Ferumbras', array_column($data['bosses'], 'name'));
    }

    public function testReportsABossAndPublishesTheEvent(): void
    {
        $user = $this->createUser();
        $user->linkDiscord(self::DISCORD_ID, 'lukasz');
        $user->setModerator(true); // sees the list below
        $this->createCharacter($user);

        $token = $this->tokenFor($user);
        $data = $this->report($token);

        self::assertResponseStatusCodeSame(201);
        self::assertSame('Ferumbras', $data['boss']['name']);
        self::assertSame('Monza', $data['server_name'], 'world name is canonicalized');
        self::assertSame(['characters' => ['Sir Tester'], 'discord_name' => 'lukasz'], $data['reported_by']);
        self::assertSame(1800, strtotime($data['expires_at']) - strtotime($data['created_at']));
        $event = $this->events()[0];
        self::assertInstanceOf(BossSpawnedEvent::class, $event);
        self::assertSame([$data['id'], 'Ferumbras', self::DISCORD_ID], [$event->spawnId, $event->bossName, $event->reportedByDiscordUserId]);
        self::assertFalse($event->roleTagged, 'the alert pings the role');
        self::assertSame(0, $this->em->getRepository(WardenSpawn::class)->count([]), 'never counted as a Warden');

        $list = $this->requestJson('GET', '/api/v1/boss-spawns?server_name=Monza', null, $token);
        self::assertSame([$data['id']], array_column($list['boss_spawns'], 'id'));
        $other = $this->requestJson('GET', '/api/v1/boss-spawns?server_name=Secura', null, $token);
        self::assertSame([], $other['boss_spawns']);
    }

    public function testTellsTheBotAboutReportsByTaggingTheRole(): void
    {
        $this->report($this->tokenFor($this->createUser(discordUserId: self::DISCORD_ID)), ['role_tagged' => true]);

        self::assertResponseStatusCodeSame(201);
        $event = $this->events()[0];
        self::assertInstanceOf(BossSpawnedEvent::class, $event);
        self::assertTrue($event->roleTagged);
    }

    public function testRejectsInvalidReports(): void
    {
        $token = $this->tokenFor($this->createUser(discordUserId: self::DISCORD_ID));

        foreach (['boss_id' => 999999, 'server_name' => 'Atlantis', 'location_description' => str_repeat('a', 256)] as $field => $value) {
            $data = $this->report($token, [$field => $value]);
            self::assertResponseStatusCodeSame(422, $field);
            self::assertSame([$field], array_column($data['violations'], 'property_path'));
        }
        self::assertSame([], $this->events());
    }

    public function testTheLocationIsOptional(): void
    {
        $user = $this->createUser(discordUserId: self::DISCORD_ID);
        $user->setModerator(true); // may report the same boss again
        $token = $this->tokenFor($user);
        $tyrn = $this->boss('Tyrn')->getId();

        self::assertSame('Ferumbras Citadel, Kharos', $this->report($token)['location'], 'its only spot');
        self::assertSame('One of: Drefia Wyrm Lair, second floor / Vandura Wyrm Cave', $this->report($token, ['boss_id' => $tyrn])['location']);
        self::assertSame('Vandura Wyrm Cave', $this->report($token, ['boss_id' => $tyrn, 'location_description' => ' Vandura Wyrm Cave '])['location']);
        self::assertSame('Vandura Wyrm Cave', $this->events()[0]->location);
    }

    public function testNeedsALinkedDiscordAccount(): void
    {
        $data = $this->report($this->tokenFor($this->createUser()));

        self::assertResponseStatusCodeSame(403);
        self::assertSame('discord_required', $data['code']);
    }

    public function testLimitsReports(): void
    {
        $user = $this->createUser(discordUserId: self::DISCORD_ID);
        $user->setModerator(true); // may report the same boss again
        $token = $this->tokenFor($user);
        for ($i = 0; $i < 5; ++$i) {
            $this->report($token);
            self::assertResponseStatusCodeSame(201);
        }
        $this->report($token);

        self::assertResponseStatusCodeSame(429);
    }

    public function testAnyPlayerMayCloseItOnce(): void
    {
        $id = $this->report($this->tokenFor($this->createUser(discordUserId: self::DISCORD_ID)))['id'];
        $other = $this->tokenFor($this->createUser('other@example.com', '223456789012345678'));

        $data = $this->requestJson('POST', "/api/v1/boss-spawns/$id/kill", null, $other);

        self::assertResponseIsSuccessful();
        self::assertSame('KILLED', $data['status']);
        $events = $this->events();
        self::assertInstanceOf(BossKilledEvent::class, $events[0]);
        self::assertSame('223456789012345678', $events[0]->killedByDiscordUserId);

        $this->requestJson('POST', "/api/v1/boss-spawns/$id/kill", null, $other);
        self::assertResponseStatusCodeSame(409);
        self::assertSame([], $this->requestJson('GET', '/api/v1/internal/boss-spawns', null, self::BOT_TOKEN)['boss_spawns']);
    }

    public function testExpiresOnlyOverdueReports(): void
    {
        $user = $this->createUser();
        $overdue = new BossSpawn($this->boss(), 'Monza', 'Somewhere', $user, new \DateTimeImmutable('-31 minutes'));
        $fresh = new BossSpawn($this->boss(), 'Monza', 'Somewhere', $user, new \DateTimeImmutable('-29 minutes'));
        $this->em->persist($overdue);
        $this->em->persist($fresh);
        $this->em->flush();

        $handler = static::getContainer()->get(ExpireBossSpawnsHandler::class);
        self::assertSame(1, $handler(new ExpireBossSpawns()));
        self::assertSame(0, $handler(new ExpireBossSpawns()));

        $this->em->refresh($overdue);
        $this->em->refresh($fresh);
        self::assertSame([WardenSpawnStatus::Expired, WardenSpawnStatus::Active], [$overdue->getStatus(), $fresh->getStatus()]);
        self::assertEquals([new BossExpiredEvent($overdue->getId()->toRfc4122(), 'Monza')], $this->events());
    }

    public function testHistoryListsBossReportsOnly(): void
    {
        [$user, $other] = [$this->createUser(discordUserId: self::DISCORD_ID), $this->createUser('other@example.com', '223456789012345678')];
        $user->setModerator(true);
        $old = $this->pastReport('Tyrn', $user, '-3 days', null);
        $new = $this->pastReport('Ferumbras', $other, '-1 day', 'Roof');
        $this->em->flush();
        $token = $this->tokenFor($user);
        $history = fn (string $query = ''): array => $this->requestJson('GET', "/api/v1/boss-spawns/history$query", null, $token);
        $ids = static fn (array $page): array => array_column($page['boss_spawns'], 'id');

        $all = $history();
        self::assertResponseIsSuccessful();
        self::assertSame([$new, $old], $ids($all));
        self::assertSame(['Roof', 'One of: Drefia Wyrm Lair, second floor / Vandura Wyrm Cave'], array_column($all['boss_spawns'], 'location_description'));
        self::assertSame(['EXPIRED', 'EXPIRED'], array_column($all['boss_spawns'], 'status'), 'overdue reads as expired');
        self::assertSame([$old], $ids($history('?boss_id='.$this->boss('Tyrn')->getId())));
        self::assertSame([$old], $ids($history('?reporter_id='.$user->getId())));
        self::assertSame([$old], $ids($history("?before=$new")));
        self::assertSame([], $ids($history('?server_name=Secura')));
        self::assertSame([], $this->requestJson('GET', '/api/v1/warden-spawns/history', null, $token)['warden_spawns']);
        self::assertCount(2, $this->requestJson('GET', '/api/v1/boss-spawns/reporters', null, $token)['reporters']);
    }

    public function testHistoryNamesWhoWasThere(): void
    {
        $user = $this->createUser();
        $user->linkDiscord(self::DISCORD_ID, 'lukasz');
        $user->setModerator(true);
        $this->createCharacter($user);
        $id = $this->pastReport('Tyrn', $user, '-1 day');
        $quiet = $this->pastReport('Tyrn', $user, '-2 days');
        $this->em->flush();
        $token = $this->tokenFor($user);
        $url = "/api/v1/internal/boss-spawns/$id/presence/";
        $put = fn (string $message, array $lists): array => $this->requestJson('PUT', $url.$message, $lists, self::BOT_TOKEN);
        [$guest, $stranger] = ['300000000000000001', '300000000000000002'];

        self::assertSame(['on_my_way' => [], 'on_site' => []], $this->requestJson('GET', $url.'11111', token: self::BOT_TOKEN));
        $put('11111', ['on_my_way' => [self::DISCORD_ID, $guest], 'names' => [$guest => 'Guest']]);
        self::assertResponseIsSuccessful();
        // The bot was restarted: it no longer knows the guest's name.
        $put('11111', ['on_my_way' => [self::DISCORD_ID], 'on_site' => [$guest, $stranger], 'names' => []]);
        $put('22222', ['on_site' => [self::DISCORD_ID]]);
        self::assertSame(['on_my_way' => [self::DISCORD_ID], 'on_site' => [$guest, $stranger]], $this->requestJson('GET', $url.'11111', token: self::BOT_TOKEN));

        $entries = array_column($this->requestJson('GET', '/api/v1/boss-spawns/history', null, $token)['boss_spawns'], null, 'id');
        self::assertSame([
            ['characters' => [], 'discord_name' => 'Guest'],
            ['characters' => [], 'discord_name' => null],
            ['characters' => ['Sir Tester'], 'discord_name' => 'lukasz'],
        ], $entries[$id]['on_site']);
        self::assertSame([], $entries[$id]['on_my_way'], 'on site on another server');
        self::assertSame([[], []], [$entries[$quiet]['on_site'], $entries[$quiet]['on_my_way']]);

        $this->requestJson('GET', $url.'11111', token: $token);
        self::assertResponseStatusCodeSame(403, 'only for the bot');
    }

    public function testStats(): void
    {
        $user = $this->createUser(discordUserId: self::DISCORD_ID);
        $other = $this->createUser('other@example.com', '223456789012345678');
        $user->setModerator(true);
        $this->pastReport('Tyrn', $other, '-1 day');
        $this->pastReport('Tyrn', $other, '-2 days');
        $this->pastReport('Ferumbras', $user, '-10 days');
        $this->em->flush();
        $token = $this->tokenFor($user);

        $week = $this->requestJson('GET', '/api/v1/boss-spawns/stats?period=7d', null, $token);
        self::assertResponseIsSuccessful();
        self::assertSame(['reports' => 2, 'killed' => 0, 'active_now' => 0], $week['totals']);
        self::assertCount(7, $week['reports_per_day']);
        self::assertSame(2, array_sum(array_column($week['reports_per_day'], 'count')));
        self::assertSame([['label' => 'Tyrn', 'count' => 2]], $week['top_bosses']);
        self::assertSame(['reports' => 0, 'rank' => null, 'reporters' => 1], $week['you']);

        $month = $this->requestJson('GET', '/api/v1/boss-spawns/stats', null, $token);
        self::assertSame(['reports' => 1, 'rank' => 2, 'reporters' => 2], $month['you']);
        self::assertSame([['label' => 'Monza', 'count' => 3]], $month['top_worlds']);
        self::assertSame(0, $this->requestJson('GET', '/api/v1/stats', null, $token)['totals']['reports'], 'Warden stats stay without them');

        // A custom range takes whole UTC days, both ends included.
        $day = new \DateTimeImmutable('-2 days', new \DateTimeZone('UTC'))->format('Y-m-d');
        $custom = $this->requestJson('GET', "/api/v1/boss-spawns/stats?period=custom&from=$day&to=$day", null, $token);
        self::assertResponseIsSuccessful();
        self::assertSame([$day, $day], [$custom['from'], $custom['to']]);
        self::assertSame(1, $custom['totals']['reports']);
        self::assertSame([['date' => $day, 'count' => 1]], $custom['reports_per_day']);
        self::assertSame([['label' => 'Tyrn', 'count' => 1]], $custom['top_bosses']);
        self::assertSame(1, $custom['you']['reporters']);
        $this->requestJson('GET', '/api/v1/boss-spawns/stats?period=custom', null, $token);
        self::assertResponseStatusCodeSame(400);

        $this->requestJson('GET', '/api/v1/boss-spawns/stats?period=1y', null, $token);
        self::assertResponseStatusCodeSame(400);
    }

    public function testStaffSeeAndDeleteAPlayersBossReports(): void
    {
        $this->client->disableReboot();
        static::getContainer()->set(AdminPolicy::class, new AdminPolicy(self::DISCORD_ID));
        $player = $this->createUser('other@example.com', '223456789012345678');
        $id = $this->pastReport('Tyrn', $player, '-1 day');
        $this->em->flush();
        $admin = $this->tokenFor($this->createUser('admin@example.com', self::DISCORD_ID));
        $playerToken = $this->tokenFor($player);
        $url = "/api/v1/admin/users/{$player->getId()}/reports";

        self::assertSame(0, $this->requestJson('GET', $url, null, $admin)['total']);
        $stats = $this->requestJson('GET', "$url?kind=boss", null, $admin);
        self::assertResponseIsSuccessful(json_encode($stats));
        self::assertSame([1, 0, 1], [$stats['total'], $stats['unconfirmed'], $stats['by_status']['expired']]);
        self::assertSame([$id, 'Tyrn'], [$stats['recent'][0]['id'], $stats['recent'][0]['monster']]);

        $this->requestJson('DELETE', "/api/v1/admin/reports/$id", null, $admin);
        self::assertResponseStatusCodeSame(404, 'not a Warden report');
        $data = $this->requestJson('DELETE', "/api/v1/admin/reports/$id?kind=boss", null, $admin);
        self::assertResponseIsSuccessful();
        self::assertSame([0, null], [$data['user']['boss_reports'], $data['user']['last_report_at']]);
        self::assertEquals([new BossDeletedEvent($id, 'Monza')], $this->events());

        $this->requestJson('GET', "$url?kind=boss", null, $playerToken);
        self::assertResponseStatusCodeSame(403);
    }

    public function testBossChannelsAreKeptApartFromWardenChannels(): void
    {
        $admin = $this->tokenFor($this->createUser('admin@example.com', self::DISCORD_ID));
        $this->fakeDiscordGuilds([['id' => self::GUILD, 'name' => 'Alpha', 'channels' => ['wardens-monza', 'bosses', 'nemesis-secura'], 'members' => [self::DISCORD_ID]]]);
        static::getContainer()->set(AdminPolicy::class, new AdminPolicy(self::DISCORD_ID));
        $warden = self::channelIdOf(self::GUILD, 0);
        $boss = self::channelIdOf(self::GUILD, 1);
        $this->em->persist(new AlertChannel(self::GUILD, 'Monza', $warden, new \DateTimeImmutable()));
        $this->em->flush();
        $put = fn (string $channel): array => $this->requestJson('PUT', '/api/v1/admin/alert-channels?kind=boss', ['guild_id' => self::GUILD, 'server_name' => 'Monza', 'channel_id' => $channel], $admin);

        self::assertSame('channel_id', $put($warden)['violations'][0]['property_path'], 'already the Wardens\' channel');
        $data = $put($boss);
        self::assertResponseIsSuccessful();
        self::assertSame('nemesis-', $data['prefix']);
        self::assertSame([$boss], array_column($data['assignments'], 'channel_id'));

        $internal = $this->requestJson('GET', '/api/v1/internal/alert-channels', token: self::BOT_TOKEN);
        self::assertSame([$warden], array_column($internal['alert_channels'], 'channel_id'));
        self::assertSame([$boss], array_column($internal['boss_channels'], 'channel_id'));

        $guilds = fn (string $query): array => $this->requestJson('GET', "/api/v1/discord-guilds?$query", null, $admin)['guilds'];
        self::assertCount(1, $guilds('server_name=Secura&kind=boss'), 'by name');
        self::assertCount(0, $guilds('server_name=Secura'));

        $data = $this->requestJson('DELETE', '/api/v1/admin/alert-channels/'.self::GUILD.'/Monza?kind=boss', null, $admin);
        self::assertSame([], $data['assignments']);
        self::assertSame(1, $this->em->getRepository(AlertChannel::class)->count(['kind' => AlertKind::Warden]));
    }

    public function testAPlayerWithoutAnAccountReportsOnDiscord(): void
    {
        $staff = $this->createUser('staff@example.com', '223456789012345678');
        $staff->setModerator(true);
        $this->em->flush();
        $token = $this->tokenFor($staff);

        $data = $this->reportOnDiscord();
        self::assertResponseStatusCodeSame(201);
        $guest = ['characters' => [], 'discord_name' => 'Guest'];
        self::assertSame($guest, $data['reported_by']);
        $event = $this->events()[0];
        self::assertInstanceOf(BossSpawnedEvent::class, $event);
        self::assertSame([self::DISCORD_ID, 'Guest', true], [$event->reportedByDiscordUserId, $event->reportedByName, $event->roleTagged]);

        self::assertSame([$data['id']], array_column($this->requestJson('GET', '/api/v1/internal/boss-spawns?server_name=Monza', null, self::BOT_TOKEN)['boss_spawns'], 'id'));
        self::assertSame($guest, $this->requestJson('GET', '/api/v1/boss-spawns', null, $token)['boss_spawns'][0]['reported_by']);
        self::assertSame($guest, $this->requestJson('GET', '/api/v1/boss-spawns/history', null, $token)['boss_spawns'][0]['reported_by']);
        $stats = $this->requestJson('GET', '/api/v1/boss-spawns/stats', null, $token);
        self::assertSame([['rank' => 1, 'player' => 'Guest', 'reports' => 1, 'is_you' => false]], $stats['leaderboard']);
        self::assertSame(['reports' => 0, 'rank' => null, 'reporters' => 1], $stats['you']);

        for ($i = 0; $i < 4; ++$i) {
            $this->reportOnDiscord();
            self::assertResponseStatusCodeSame(201);
        }
        self::assertSame('report_limit', $this->reportOnDiscord()['code']);
        self::assertResponseStatusCodeSame(429);

        $this->requestJson('POST', '/api/v1/internal/boss-spawns', [], $token);
        self::assertResponseStatusCodeSame(403, 'only for the bot');
    }

    public function testReportsOnDiscordCountForTheLinkedAccount(): void
    {
        $user = $this->createUser();
        $user->issueDiscordLinkCode('ABC123', new \DateTimeImmutable('+5 minutes'));
        $user->setModerator(true);
        $this->em->flush();
        $token = $this->tokenFor($user);
        $before = $this->reportOnDiscord()['id'];

        $this->requestJson('POST', '/api/v1/internal/discord-links', ['code' => 'ABC123', 'discord_user_id' => self::DISCORD_ID], self::BOT_TOKEN);
        self::assertResponseIsSuccessful();
        $after = $this->reportOnDiscord()['id'];

        $history = $this->requestJson('GET', '/api/v1/boss-spawns/history?reporter_id='.$user->getId(), null, $token);
        self::assertEqualsCanonicalizing([$before, $after], array_column($history['boss_spawns'], 'id'), 'the earlier one is taken over');

        $this->em->find(\App\Entity\User::class, $user->getId())->block(new \DateTimeImmutable());
        $this->em->flush();
        self::assertSame('account_blocked', $this->reportOnDiscord()['code']);
    }

    private function reportOnDiscord(): array
    {
        return $this->requestJson('POST', '/api/v1/internal/boss-spawns', [
            'discord_user_id' => self::DISCORD_ID,
            'discord_name' => 'Guest',
            'boss_id' => $this->boss()->getId(),
            'server_name' => 'monza',
            'discord_guild_id' => self::GUILD,
            'role_tagged' => true,
        ], self::BOT_TOKEN);
    }

    /** @param array<string, mixed> $override */
    private function report(string $token, array $override = []): array
    {
        return $this->requestJson('POST', '/api/v1/boss-spawns', $override + [
            'boss_id' => $this->boss()->getId(),
            'server_name' => 'monza',
        ], $token);
    }

    private function pastReport(string $boss, \App\Entity\User $by, string $when, ?string $location = 'Somewhere'): string
    {
        $spawn = new BossSpawn($this->boss($boss), 'Monza', $location, $by, new \DateTimeImmutable($when));
        $this->em->persist($spawn);

        return $spawn->getId()->toRfc4122();
    }

    private function boss(string $name = 'Ferumbras'): Boss
    {
        return $this->em->getRepository(Boss::class)->findOneBy(['name' => $name]);
    }

    /** @return list<object> */
    private function events(): array
    {
        return array_map(static fn ($envelope): object => $envelope->getMessage(), static::getContainer()->get('messenger.transport.discord_events')->getSent());
    }
}
