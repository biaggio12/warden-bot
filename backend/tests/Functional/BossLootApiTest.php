<?php

namespace App\Tests\Functional;

use App\Entity\Boss;
use App\Entity\BossSpawn;
use App\Entity\BossSpawnPresence;
use App\Entity\LootRequest;
use App\Entity\User;
use App\Message\LootReminderEvent;
use App\Security\AdminPolicy;

final class BossLootApiTest extends ApiTestCase
{
    private const REPORTER = '123456789012345678';
    private const ANNA = '300000000000000001';
    private const BOB = '300000000000000002';
    private const CARL = '300000000000000003';
    private const GUILD = '100000000000000001';

    private User $reporter;

    protected function setUp(): void
    {
        parent::setUp();
        $this->reporter = $this->createUser(discordUserId: self::REPORTER);
    }

    public function testAsksEveryoneOnSiteOnce(): void
    {
        $id = $this->deadBoss();

        $data = $this->ask($id);
        self::assertResponseStatusCodeSame(201);
        self::assertSame([self::ANNA, self::BOB], $data['notify'], 'not the reporter, not those on the way');
        self::assertSame(['Anna', null], array_column($data['loot']['players'], 'name'));
        self::assertSame(['WAITING', 'WAITING'], array_column($data['loot']['players'], 'status'));
        self::assertTrue($data['loot']['open']);
        self::assertSame(48 * 3600, strtotime($data['loot']['expires_at']) - strtotime($data['loot']['asked_at']));

        self::assertSame('already_asked', $this->ask($id)['code']);
        self::assertResponseStatusCodeSame(409);
    }

    public function testOnlyTheReporterMayAskAndOnlyInTime(): void
    {
        $id = $this->deadBoss();
        $this->ask($id, self::ANNA);
        self::assertResponseStatusCodeSame(403);
        $this->post($id, 'ask', ['discord_user_id' => self::REPORTER]);
        self::assertResponseStatusCodeSame(422, 'no server');

        $this->ask($this->boss('now'));
        self::assertResponseStatusCodeSame(409, 'still alive');
        $this->ask($this->boss('-49 hours'));
        self::assertResponseStatusCodeSame(409, 'too old');

        $this->em->find(User::class, $this->reporter->getId())->block(new \DateTimeImmutable());
        $this->em->flush();
        self::assertSame('account_blocked', $this->ask($id)['code']);
    }

    public function testCollectsTheScreenshots(): void
    {
        $id = $this->deadBoss();
        $this->ask($id);

        self::assertNull($this->screenshot($id, self::ANNA, '9000001')['previous']);
        self::assertResponseIsSuccessful();
        $again = $this->screenshot($id, self::ANNA, '9000002');
        self::assertSame(['channel_id' => '80000', 'message_id' => '9000001'], $again['previous'], 'replaces the first one');
        $this->screenshot($id, self::CARL, '9000003', 'Carl');
        self::assertResponseIsSuccessful('was not on the list');

        $loot = $this->requestJson('GET', "/api/v1/internal/boss-loot/$id", token: self::BOT_TOKEN)['loot'];
        self::assertSame(['SENT', 'WAITING', 'SENT'], array_column($loot['players'], 'status'));
        self::assertSame('https://discord.com/channels/'.self::GUILD.'/80000/9000002', $loot['players'][0]['message_url']);
    }

    public function testTheReporterCorrectsTheList(): void
    {
        $id = $this->deadBoss();
        $this->ask($id);
        $this->screenshot($id, self::ANNA, '9000001');
        $change = fn (array $body, string $by = self::REPORTER): array => $this->post($id, 'players', ['discord_user_id' => $by] + $body);

        $data = $change(['add' => [self::CARL => 'Carl', self::REPORTER => 'me'], 'remove' => [self::ANNA, self::BOB]]);
        self::assertResponseIsSuccessful();
        self::assertSame([self::CARL], $data['notify']);
        self::assertSame([self::ANNA, self::CARL], array_column($data['loot']['players'], 'discord_user_id'), 'who sent one stays');

        $data = $change(['add' => [self::BOB => 'Bob']]);
        self::assertSame([], $data['notify'], 'back on the list, but not messaged twice');
        self::assertCount(3, $data['loot']['players']);

        $change(['remove' => [self::BOB]], self::CARL);
        self::assertResponseStatusCodeSame(403);
    }

    public function testRefusesMorePlayersThanTheLimitAndKeepsTheList(): void
    {
        $id = $this->deadBoss();
        $this->ask($id);
        $batch = static fn (int $from, int $count): array => array_combine(array_map(static fn (int $i): string => (string) (400000000000000000 + $i), range($from, $from + $count - 1)), array_fill(0, $count, 'X'));
        $this->post($id, 'players', ['discord_user_id' => self::REPORTER, 'add' => $batch(0, 25)]);
        self::assertResponseIsSuccessful();

        $this->post($id, 'players', ['discord_user_id' => self::REPORTER, 'add' => $batch(100, 24)]);
        self::assertResponseStatusCodeSame(422);
        $loot = $this->requestJson('GET', "/api/v1/internal/boss-loot/$id", token: self::BOT_TOKEN)['loot'];
        self::assertCount(27, $loot['players']);
    }

    public function testRemindsEachPlayerOnce(): void
    {
        $id = $this->deadBoss();
        $this->ask($id);
        $this->screenshot($id, self::ANNA, '9000001');
        $this->post($id, 'unreachable', ['players' => [self::BOB]]);
        self::assertResponseIsSuccessful();
        $remind = fn (): array => $this->post($id, 'remind', ['discord_user_id' => self::REPORTER]);

        $data = $remind();
        self::assertSame([self::BOB], $data['notify']);
        self::assertSame([false, true], array_column($data['loot']['players'], 'dm_failed'));
        self::assertSame([], $remind()['notify']);
    }

    public function testNothingChangesOnceTheTimeIsOver(): void
    {
        $id = $this->deadBoss();
        $this->screenshot($id, self::ANNA, '9000001');
        self::assertResponseStatusCodeSame(404, 'nobody asked');

        $spawn = $this->em->find(BossSpawn::class, $id);
        $this->em->persist(new LootRequest($spawn, self::GUILD, new \DateTimeImmutable('-49 hours')));
        $this->em->flush();
        $this->screenshot($id, self::ANNA, '9000001');
        self::assertResponseStatusCodeSame(409);
    }

    public function testListsTheReportersReports(): void
    {
        $asked = $this->deadBoss();
        $this->ask($asked);
        $open = $this->boss('-3 hours');
        $this->boss('-3 days');
        $list = fn (string $user): array => $this->requestJson('GET', "/api/v1/internal/boss-loot?discord_user_id=$user", token: self::BOT_TOKEN)['reports'];

        $reports = $list(self::REPORTER);
        self::assertResponseIsSuccessful();
        self::assertSame([$asked, $open], array_column($reports, 'spawn_id'));
        self::assertNotNull($reports[0]['loot']);
        self::assertNull($reports[1]['loot']);
        self::assertSame([], $list(self::ANNA));
    }

    public function testTheHistoryShowsTheListToTheReporterAndAdmins(): void
    {
        $id = $this->deadBoss();
        $this->ask($id);
        $history = function (User $viewer): array {
            $viewer->setModerator(true); // sees the bosses, but is no admin

            return $this->requestJson('GET', '/api/v1/boss-spawns/history', token: $this->tokenFor($viewer))['boss_spawns'][0];
        };

        $own = $history($this->em->find(User::class, $this->reporter->getId()))['loot'];
        self::assertCount(2, $own['players']);
        self::assertTrue($own['is_yours']);
        self::assertArrayNotHasKey('loot', $history($this->createUser('other@example.com')));

        $this->requestJson('GET', "/api/v1/internal/boss-loot/$id", token: $this->tokenFor($this->em->find(User::class, $this->reporter->getId())));
        self::assertResponseStatusCodeSame(403, 'only for the bot');
    }

    public function testAnAdminRemindsForTheReporterButChangesNothingElse(): void
    {
        $this->client->disableReboot();
        static::getContainer()->set(AdminPolicy::class, new AdminPolicy(self::CARL));
        $id = $this->deadBoss();
        $this->ask($id);
        $this->boss('-2 hours');
        $list = fn (string $user): array => array_column($this->requestJson('GET', "/api/v1/internal/boss-loot?discord_user_id=$user", token: self::BOT_TOKEN)['reports'], 'spawn_id');

        self::assertSame([$id], $list(self::CARL), 'only what was asked for');
        self::assertCount(2, $list(self::REPORTER), 'an own report is listed once');
        self::assertSame([], $list(self::ANNA));

        $this->post($id, 'remind', ['discord_user_id' => self::ANNA]);
        self::assertResponseStatusCodeSame(403);
        self::assertSame([self::ANNA, self::BOB], $this->post($id, 'remind', ['discord_user_id' => self::CARL])['notify']);
        self::assertSame([], $this->post($id, 'remind', ['discord_user_id' => self::REPORTER])['notify'], 'still once per player');
        $this->post($id, 'players', ['discord_user_id' => self::CARL, 'remove' => [self::ANNA]]);
        self::assertResponseStatusCodeSame(403);

        $admin = $this->createUser('admin@example.com', self::CARL);
        $admin->block(new \DateTimeImmutable());
        $this->em->flush();
        self::assertSame([], $list(self::CARL), 'a blocked admin');
    }

    public function testTheReporterRemindsFromTheWebsite(): void
    {
        $this->client->disableReboot();
        $id = $this->deadBoss();
        $reporter = $this->tokenFor($this->em->find(User::class, $this->reporter->getId()));
        $other = $this->tokenFor($this->createUser('other@example.com', self::ANNA));
        $remind = fn (string $token): array => $this->requestJson('POST', "/api/v1/boss-spawns/$id/loot/remind", token: $token);
        $sent = static fn (): array => array_map(static fn ($e): object => $e->getMessage(), static::getContainer()->get('messenger.transport.discord_events')->getSent());

        $remind($reporter);
        self::assertResponseStatusCodeSame(404, 'nobody asked');
        $this->ask($id);
        $remind($other);
        self::assertResponseStatusCodeSame(403);
        self::assertSame([], $sent());

        self::assertSame(['players' => 2], $remind($reporter));
        self::assertResponseStatusCodeSame(202);
        self::assertEquals([new LootReminderEvent($id, 'Monza', self::REPORTER)], $sent());

        self::assertSame([self::ANNA, self::BOB], $this->post($id, 'remind', ['discord_user_id' => self::REPORTER])['notify'], 'left to the bot');
        $remind($reporter);
        self::assertResponseStatusCodeSame(409, 'everyone was reminded');
        self::assertSame([], $sent(), 'each request starts with an empty transport');
    }

    public function testAnAdminSeesTheListOfOthers(): void
    {
        $this->client->disableReboot();
        static::getContainer()->set(AdminPolicy::class, new AdminPolicy(self::CARL));
        $id = $this->deadBoss();
        $this->ask($id);
        $admin = $this->tokenFor($this->createUser('admin@example.com', self::CARL));

        $loot = $this->requestJson('GET', '/api/v1/boss-spawns/history', token: $admin)['boss_spawns'][0]['loot'];
        self::assertCount(2, $loot['players']);
        self::assertFalse($loot['is_yours']);

        $this->requestJson('POST', "/api/v1/boss-spawns/$id/loot/remind", token: $admin);
        self::assertResponseStatusCodeSame(202);
        self::assertEquals(new LootReminderEvent($id, 'Monza', self::CARL), static::getContainer()->get('messenger.transport.discord_events')->getSent()[0]->getMessage());
    }

    public function testAdminsSeeWhoIsLateAfterADay(): void
    {
        $this->client->disableReboot();
        static::getContainer()->set(AdminPolicy::class, new AdminPolicy(self::CARL));
        $asked = function (string $when, bool $sent = false): string {
            $id = $this->boss($when);
            $request = new LootRequest($this->em->find(BossSpawn::class, $id), self::GUILD, new \DateTimeImmutable($when));
            $request->add(self::ANNA, 'Anna');
            if ($sent) {
                $request->submit(self::ANNA, 'Anna', '80000', '9000001');
            }
            $this->em->persist($request);
            $this->em->flush();

            return $id;
        };
        $asked('-23 hours');
        $open = $asked('-25 hours');
        $asked('-26 hours', true);
        $closed = $asked('-3 days');
        $asked('-8 days');
        $admin = $this->tokenFor($this->createUser('admin@example.com', self::CARL));
        $other = $this->tokenFor($this->createUser('other@example.com'));

        $reports = $this->requestJson('GET', '/api/v1/admin/missing-loot', token: $admin)['reports'];
        self::assertResponseIsSuccessful();
        self::assertSame([$open, $closed], array_column($reports, 'id'));
        self::assertSame([true, false], array_column(array_column($reports, 'loot'), 'open'));
        self::assertSame('Anna', $reports[0]['loot']['players'][0]['name']);

        $this->requestJson('GET', '/api/v1/admin/missing-loot', token: $other);
        self::assertResponseStatusCodeSame(403);
    }

    public function testTheLootChannelIsChosenOnItsOwn(): void
    {
        $this->fakeDiscordGuilds([['id' => self::GUILD, 'name' => 'Alpha', 'channels' => ['general', 'drops'], 'members' => []]]);
        static::getContainer()->set(AdminPolicy::class, new AdminPolicy(self::REPORTER));
        $drops = self::channelIdOf(self::GUILD, 1);

        $data = $this->requestJson('PUT', '/api/v1/admin/alert-channels?kind=loot', ['guild_id' => self::GUILD, 'server_name' => 'Monza', 'channel_id' => $drops], $this->tokenFor($this->reporter));
        self::assertResponseIsSuccessful();
        self::assertSame('loot-', $data['prefix']);

        $internal = $this->requestJson('GET', '/api/v1/internal/alert-channels', token: self::BOT_TOKEN);
        self::assertSame([[], [$drops]], [$internal['boss_channels'], array_column($internal['loot_channels'], 'channel_id')]);
    }

    public function testAReporterWithoutAnAccountAsksToo(): void
    {
        $boss = $this->em->getRepository(Boss::class)->findOneBy(['name' => 'Ferumbras']);
        $spawn = new BossSpawn($boss, 'Monza', null, null, new \DateTimeImmutable('-1 hour'), guestDiscordUserId: self::CARL, guestDiscordName: 'Carl');
        $this->em->persist($spawn);
        $this->em->flush();
        $id = $spawn->getId()->toRfc4122();
        $reports = fn (string $by): array => array_column($this->requestJson('GET', "/api/v1/internal/boss-loot?discord_user_id=$by", token: self::BOT_TOKEN)['reports'], 'spawn_id');

        self::assertSame([[$id], []], [$reports(self::CARL), $reports(self::ANNA)]);
        $this->ask($id, self::ANNA);
        self::assertResponseStatusCodeSame(403);
        self::assertSame(self::CARL, $this->ask($id, self::CARL)['reported_by_discord_user_id']);
        self::assertResponseStatusCodeSame(201);
    }

    /** Two alerts: Anna and the reporter on site on one, Bob on the other; Carl only on the way. */
    private function deadBoss(): string
    {
        $id = $this->boss('-1 hour');
        $spawn = $this->em->find(BossSpawn::class, $id);
        $now = new \DateTimeImmutable();
        $first = new BossSpawnPresence($spawn, '11111', $now);
        $first->replace([self::CARL], [self::ANNA, self::REPORTER], [self::ANNA => 'Anna'], $now);
        $second = new BossSpawnPresence($spawn, '22222', $now);
        $second->replace([], [self::ANNA, self::BOB], [], $now);
        $this->em->persist($first);
        $this->em->persist($second);
        $this->em->flush();

        return $id;
    }

    private function boss(string $when): string
    {
        $boss = $this->em->getRepository(Boss::class)->findOneBy(['name' => 'Ferumbras']);
        $spawn = new BossSpawn($boss, 'Monza', null, $this->em->find(User::class, $this->reporter->getId()), new \DateTimeImmutable($when));
        $this->em->persist($spawn);
        $this->em->flush();

        return $spawn->getId()->toRfc4122();
    }

    private function ask(string $id, string $by = self::REPORTER): array
    {
        return $this->post($id, 'ask', ['discord_user_id' => $by, 'guild_id' => self::GUILD]);
    }

    private function screenshot(string $id, string $by, string $message, ?string $name = null): array
    {
        return $this->post($id, 'screenshots', ['discord_user_id' => $by, 'name' => $name, 'channel_id' => '80000', 'message_id' => $message]);
    }

    /** @param array<string, mixed> $body */
    private function post(string $id, string $action, array $body): array
    {
        return $this->requestJson('POST', "/api/v1/internal/boss-loot/$id/$action", $body, self::BOT_TOKEN);
    }
}
