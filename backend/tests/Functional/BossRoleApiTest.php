<?php

namespace App\Tests\Functional;

use App\Entity\Boss;
use App\Entity\BossRole;
use App\Entity\BossRoleBan;
use App\Entity\BossSpawn;
use App\Entity\LootRequest;
use App\Entity\User;
use App\Message\BossRoleChangedEvent;
use App\Message\FollowUpLoot;
use App\Message\LootReminderEvent;
use App\MessageHandler\FollowUpLootHandler;
use App\Security\AdminPolicy;
use Symfony\Component\HttpClient\MockHttpClient;
use Symfony\Component\HttpClient\Response\JsonMockResponse;
use Symfony\Component\HttpClient\Response\MockResponse;

/** Boss roles: chosen by an admin, taken over a missing loot screenshot, given back by itself. */
final class BossRoleApiTest extends ApiTestCase
{
    private const GUILD = '100000000000000001';
    private const ROLE = '700000000000000001';
    private const TOP_ROLE = '700000000000000002';
    private const BOT_ROLE = '700000000000000003';
    private const BOT = '900000000000000001';
    private const ADMIN = '300000000000000009';
    private const ANNA = '300000000000000001';
    private const BOB = '300000000000000002';

    private string $admin;
    private User $reporter;
    /** @var array<string, list<string>> roles of the server's members */
    private array $members = [self::BOT => [self::BOT_ROLE], self::ANNA => [self::ROLE], self::BOB => []];
    private int $changeStatus = 204;

    protected function setUp(): void
    {
        parent::setUp();
        $this->client->disableReboot();
        static::getContainer()->set(AdminPolicy::class, new AdminPolicy(self::ADMIN));
        static::getContainer()->set('discord.client', new MockHttpClient($this->discord(...), 'https://discord.com/api/v10/'));
        $this->admin = $this->tokenFor($this->createUser('admin@example.com', self::ADMIN));
        $this->reporter = $this->createUser();
    }

    public function testAnAdminChoosesTheRoleOfAWorld(): void
    {
        $put = fn (?string $role, ?string $token = null): array => $this->requestJson('PUT', '/api/v1/admin/boss-roles', ['guild_id' => self::GUILD, 'server_name' => 'monza', 'role_id' => $role], $token ?? $this->admin);

        $server = $this->requestJson('GET', '/api/v1/admin/boss-roles', token: $this->admin)['servers'][0];
        self::assertTrue($server['can_manage']);
        self::assertSame([[self::TOP_ROLE, false], [self::BOT_ROLE, false], [self::ROLE, true]], array_map(static fn (array $r): array => [$r['id'], $r['assignable']], $server['roles']), 'without @everyone and other bots');

        $put(self::TOP_ROLE);
        self::assertResponseStatusCodeSame(422, 'above the bot');
        $put('700000000000000099');
        self::assertResponseStatusCodeSame(422, 'unknown');
        self::assertSame([['guild_id' => self::GUILD, 'server_name' => 'Monza', 'role_id' => self::ROLE]], $put(self::ROLE)['assignments']);
        self::assertSame([], $put(null)['assignments']);
        $put(self::ROLE, $this->tokenFor($this->createUser('other@example.com', self::BOB)));
        self::assertResponseStatusCodeSame(403);
    }

    public function testTakesTheRoleUntilEveryScreenshotIsThere(): void
    {
        $first = $this->loot('-3 days');
        $second = $this->loot('-4 days');
        $this->act($first, self::ANNA, 'take-role');
        self::assertResponseStatusCodeSame(409, 'no role chosen');
        $this->em->persist(new BossRole(self::GUILD, 'Monza', self::ROLE));
        $this->em->flush();

        $this->act($this->loot('-25 hours'), self::ANNA, 'take-role');
        self::assertResponseStatusCodeSame(409, 'still time');
        $this->act($first, self::BOB, 'take-role');
        self::assertResponseStatusCodeSame(409, 'has no such role');
        $this->changeStatus = 403;
        $this->act($first, self::ANNA, 'take-role');
        self::assertResponseStatusCodeSame(502);
        self::assertSame([], $this->state()['taken_roles'], 'nothing is noted when Discord refuses');

        $this->changeStatus = 204;
        $state = $this->act($first, self::ANNA, 'take-role');
        self::assertResponseIsSuccessful();
        self::assertSame([], $this->members[self::ANNA]);
        self::assertSame(['Anna', ['Ferumbras', 'Ferumbras']], [$state['taken_roles'][0]['name'], $state['taken_roles'][0]['owed']]);
        $event = $this->events()[0];
        self::assertInstanceOf(BossRoleChangedEvent::class, $event);
        self::assertTrue($event->taken);
        self::assertSame([$first, $second], array_column($event->owed, 'spawn_id'));

        $this->screenshot($first, self::ANNA);
        self::assertResponseIsSuccessful('late, but owed');
        self::assertSame([], $this->members[self::ANNA], 'one more to go');
        $this->screenshot($first, self::ANNA);
        self::assertResponseStatusCodeSame(409, 'no longer owed, so it is over');
        $this->screenshot($second, self::ANNA);
        self::assertSame([self::ROLE], $this->members[self::ANNA]);
        self::assertFalse($this->events()[0]->taken);
        self::assertSame([], $this->state()['taken_roles']);

        $history = $this->requestJson('GET', '/api/v1/admin/actions', token: $this->admin)['actions'];
        self::assertSame([['The bot', 'return_boss_role'], ['admin', 'take_boss_role']], array_map(static fn (array $a): array => [strtok($a['admin'], '@'), $a['action']], $history));
    }

    public function testAnAdminExcusesOrGivesTheRoleBack(): void
    {
        $id = $this->loot('-3 days');
        $this->em->persist(new BossRole(self::GUILD, 'Monza', self::ROLE));
        $this->em->flush();

        self::assertSame([[self::ANNA, 'WAITING'], [self::BOB, 'EXCUSED']], array_map(static fn (array $p): array => [$p['discord_user_id'], $p['status']], $this->act($id, self::BOB, 'excuse')['reports'][0]['loot']['players']));
        $this->act($id, self::BOB, 'excuse');
        self::assertResponseStatusCodeSame(409);

        $this->act($id, self::ANNA, 'take-role');
        $back = fn (): array => $this->requestJson('POST', '/api/v1/admin/missing-loot/taken-roles/'.self::GUILD.'/Monza/'.self::ANNA.'/give-back', token: $this->admin);
        $this->changeStatus = 500;
        $back();
        self::assertResponseStatusCodeSame(502);
        self::assertCount(1, $this->state()['taken_roles']);

        // The scheduled job keeps trying.
        $this->changeStatus = 204;
        static::getContainer()->get(FollowUpLootHandler::class)(new FollowUpLoot());
        self::assertSame([self::ROLE], $this->members[self::ANNA]);
        self::assertSame([[], []], [$this->state()['taken_roles'], $this->state()['reports']]);
        $back();
        self::assertResponseStatusCodeSame(404);
    }

    public function testOnlyAdminsDecide(): void
    {
        $id = $this->loot('-3 days');
        $player = $this->tokenFor($this->createUser('other@example.com', self::BOB));
        foreach (["$id/players/".self::ANNA.'/excuse', "$id/players/".self::ANNA.'/take-role', 'taken-roles/'.self::GUILD.'/Monza/'.self::ANNA.'/give-back'] as $path) {
            $this->requestJson('POST', "/api/v1/admin/missing-loot/$path", token: $player);
            self::assertResponseStatusCodeSame(403, $path);
        }
        self::assertSame(0, $this->em->getRepository(BossRoleBan::class)->count());
    }

    public function testRemindsByItselfOnceAfterADay(): void
    {
        $this->loot('-23 hours');
        $due = $this->loot('-25 hours');
        $this->loot('-49 hours');
        $handler = static::getContainer()->get(FollowUpLootHandler::class);

        self::assertSame(1, $handler(new FollowUpLoot()));
        self::assertEquals([new LootReminderEvent($due, 'Monza', null)], $this->events());
        self::assertSame(0, $handler(new FollowUpLoot()), 'once');
        self::assertSame([self::ANNA, self::BOB], $this->bot($due, 'auto-remind', [])['notify']);
    }

    public function testPlayersWithoutLootOrNotThereAreNotMissing(): void
    {
        $id = $this->loot('-25 hours');
        $answer = fn (string $player, string $answer): array => $this->bot($id, 'decline', ['discord_user_id' => $player, 'answer' => $answer]);

        $answer(self::ANNA, 'NO_LOOT');
        self::assertSame(['ABSENT'], array_column(\array_slice($answer(self::BOB, 'ABSENT')['loot']['players'], 1), 'status'));
        self::assertSame([], $this->state()['reports']);
        $answer(self::ADMIN, 'ABSENT');
        self::assertResponseStatusCodeSame(409, 'not on the list');
        $answer(self::ANNA, 'EXCUSED');
        self::assertResponseStatusCodeSame(422);

        $this->screenshot($id, self::ANNA);
        self::assertResponseIsSuccessful('found one after all');
        $answer(self::ANNA, 'NO_LOOT');
        self::assertResponseStatusCodeSame(409);

        $this->reporter = $this->em->find(User::class, $this->reporter->getId());
        $this->reporter->linkDiscord('300000000000000008');
        $this->em->flush();
        self::assertSame([self::BOB], $this->bot($id, 'players', ['discord_user_id' => '300000000000000008', 'add' => [self::BOB => 'Bob']])['notify'], 'the reporter insists');
    }

    public function testCountsHowOftenPlayersAnswer(): void
    {
        $this->screenshot($this->loot('-1 hour'), self::ANNA);
        $this->loot('-3 days');
        $this->loot('-40 days');
        $players = $this->state()['players'];

        self::assertSame([[self::BOB, 1, 0, 1], [self::ANNA, 2, 1, 1]], [
            [...array_values(array_diff_key($players[1], ['name' => 1]))],
            [...array_values(array_diff_key($players[0], ['name' => 1]))],
        ]);
    }

    public function testTellsTheBotWhichRequestsEndedIncomplete(): void
    {
        $ended = $this->loot('-50 hours');
        $this->loot('-3 days');
        $this->loot('-1 hour');
        $query = http_build_query(['since' => (new \DateTimeImmutable('-1 day'))->format('Y-m-d\TH:i:s\Z'), 'until' => (new \DateTimeImmutable())->format('Y-m-d\TH:i:s\Z')]);

        self::assertSame([$ended], array_column($this->requestJson('GET', "/api/v1/internal/boss-loot/ended?$query", token: self::BOT_TOKEN)['reports'], 'spawn_id'));
    }

    /** A dead boss on Monza whose loot was asked for then; Anna and Bob owe a screenshot. */
    private function loot(string $when): string
    {
        $boss = $this->em->getRepository(Boss::class)->findOneBy(['name' => 'Ferumbras']);
        $spawn = new BossSpawn($boss, 'Monza', null, $this->em->find(User::class, $this->reporter->getId()), new \DateTimeImmutable($when));
        $request = new LootRequest($spawn, self::GUILD, new \DateTimeImmutable($when));
        $request->add(self::ANNA, 'Anna');
        $request->add(self::BOB, 'Bob');
        $this->em->persist($spawn);
        $this->em->persist($request);
        $this->em->flush();

        return $spawn->getId()->toRfc4122();
    }

    private function act(string $id, string $player, string $action): array
    {
        return $this->requestJson('POST', "/api/v1/admin/missing-loot/$id/players/$player/$action", token: $this->admin);
    }

    private function state(): array
    {
        return $this->requestJson('GET', '/api/v1/admin/missing-loot', token: $this->admin);
    }

    /** @param array<string, mixed> $body */
    private function bot(string $id, string $action, array $body): array
    {
        return $this->requestJson('POST', "/api/v1/internal/boss-loot/$id/$action", $body, self::BOT_TOKEN);
    }

    private function screenshot(string $id, string $player): array
    {
        return $this->bot($id, 'screenshots', ['discord_user_id' => $player, 'channel_id' => '80000', 'message_id' => '9000001']);
    }

    /** @return list<object> published by the last request */
    private function events(): array
    {
        return array_map(static fn ($e): object => $e->getMessage(), static::getContainer()->get('messenger.transport.discord_events')->getSent());
    }

    private function discord(string $method, string $url): MockResponse
    {
        $path = substr((string) parse_url($url, \PHP_URL_PATH), \strlen('/api/v10/'));
        if (1 === preg_match('#^guilds/\d+/members/(\d+)/roles/(\d+)$#', $path, $m)) {
            if ($this->changeStatus < 300) {
                $this->members[$m[1]] = 'PUT' === $method ? [...$this->members[$m[1]], $m[2]] : array_values(array_diff($this->members[$m[1]], [$m[2]]));
            }

            return new MockResponse('', ['http_code' => $this->changeStatus]);
        }
        if (1 === preg_match('#^guilds/\d+/members/(\d+)$#', $path, $m)) {
            return isset($this->members[$m[1]]) ? new JsonMockResponse(['roles' => $this->members[$m[1]]]) : new JsonMockResponse([], ['http_code' => 404]);
        }

        return new JsonMockResponse(match ($path) {
            'users/@me' => ['id' => self::BOT],
            'users/@me/guilds' => [['id' => self::GUILD, 'name' => 'Alpha']],
            'guilds/'.self::GUILD.'/channels' => [],
            'guilds/'.self::GUILD.'/roles' => [
                ['id' => self::GUILD, 'name' => '@everyone', 'position' => 0, 'permissions' => '1024'],
                ['id' => self::ROLE, 'name' => 'Boss Monza', 'position' => 1, 'permissions' => '0'],
                ['id' => '700000000000000004', 'name' => 'Other bot', 'position' => 2, 'permissions' => '0', 'managed' => true],
                ['id' => self::BOT_ROLE, 'name' => 'Bot', 'position' => 3, 'permissions' => (string) (1 << 28)],
                ['id' => self::TOP_ROLE, 'name' => 'Boss', 'position' => 4, 'permissions' => '0'],
            ],
        });
    }
}
