<?php

namespace App\Tests\Functional;

use App\Entity\CharacterKilledMonster;
use App\Entity\Monster;
use App\Entity\User;
use App\Entity\WardenSpawn;

final class StatsApiTest extends ApiTestCase
{
    /** @var array<string, Monster> per test: the entity manager is reset between tests */
    private array $monsters = [];

    private function spawn(User $reporter, string $monsterName, string $ago, ?string $city = 'Venore', string $world = 'Monza'): void
    {
        $this->monsters[$monsterName] ??= $this->createMonster($monsterName);
        $this->em->persist(new WardenSpawn($this->monsters[$monsterName], $world, 'Somewhere', $reporter, 7, new \DateTimeImmutable($ago), $city));
        $this->em->flush();
    }

    public function testAggregatesLeaderboardAndOwnStats(): void
    {
        $me = $this->createUser('me@example.com');
        $rival = $this->createUser('rival@example.com', '777000');
        $rival->linkDiscord('777000', 'Rival');
        $quiet = $this->createUser('quiet@example.com');
        $this->createCharacter($me, 'My Knight');

        $this->spawn($me, 'Dragon', '-1 minute');
        $this->spawn($me, 'Dragon', '-2 days', 'Thais');
        $this->spawn($rival, 'Hydra', '-3 hours', null, 'Secura');
        $this->spawn($rival, 'Hydra', '-4 hours');
        $this->spawn($rival, 'Dragon', '-5 hours');
        $this->spawn($quiet, 'Hydra', '-20 days');

        $week = $this->requestJson('GET', '/api/v1/stats?period=7d', token: $this->tokenFor($me));

        self::assertResponseIsSuccessful();
        self::assertSame(['reports' => 5, 'reporters' => 2, 'monsters' => 2, 'active_now' => 1], $week['totals']);
        self::assertCount(7, $week['reports_per_day']);
        self::assertSame(5, array_sum(array_column($week['reports_per_day'], 'count')));
        self::assertSame([['label' => 'Dragon', 'count' => 3], ['label' => 'Hydra', 'count' => 2]], $week['top_monsters']);
        self::assertSame([['label' => 'Venore', 'count' => 3], ['label' => 'Thais', 'count' => 1]], $week['top_cities']);
        self::assertSame([
            ['rank' => 1, 'player' => 'Rival', 'reports' => 3, 'is_you' => false],
            ['rank' => 2, 'player' => 'me…', 'reports' => 2, 'is_you' => true],
        ], $week['leaderboard']);
        self::assertSame(2, $week['you']['rank']);
        self::assertSame(2, $week['you']['reports_all_time']);
        self::assertSame('My Knight', $week['you']['characters'][0]['name']);

        $all = $this->requestJson('GET', '/api/v1/stats?period=all', token: $this->tokenFor($me));
        self::assertSame(6, $all['totals']['reports']);
        self::assertCount(90, $all['reports_per_day']);
        self::assertSame('qu…', $all['leaderboard'][2]['player'], 'e-mail addresses are never shown in full');
    }

    public function testCustomPeriodCountsOnlyReportsInsideTheWindow(): void
    {
        $me = $this->createUser('me@example.com');
        $this->spawn($me, 'Dragon', '-1 minute');
        $this->spawn($me, 'Dragon', '-3 days');
        $this->spawn($me, 'Hydra', '-4 days');
        $this->spawn($me, 'Hydra', '-10 days');

        $from = (new \DateTimeImmutable('-5 days'))->format('Y-m-d');
        $to = (new \DateTimeImmutable('-2 days'))->format('Y-m-d');
        $stats = $this->requestJson('GET', "/api/v1/stats?period=custom&from=$from&to=$to", token: $this->tokenFor($me));

        self::assertResponseIsSuccessful();
        self::assertSame(['custom', $from, $to], [$stats['period'], $stats['from'], $stats['to']]);
        self::assertSame(2, $stats['totals']['reports']);
        self::assertCount(4, $stats['reports_per_day']);
        self::assertSame($from, $stats['reports_per_day'][0]['date']);
        self::assertSame(2, array_sum(array_column($stats['reports_per_day'], 'count')));
        self::assertSame(2, $stats['you']['reports']);
        self::assertSame(4, $stats['you']['reports_all_time']);
    }

    public function testCustomPeriodChartStopsAtToday(): void
    {
        $me = $this->createUser('me@example.com');
        $today = new \DateTimeImmutable('now', new \DateTimeZone('UTC'));
        $from = $today->modify('-2 days')->format('Y-m-d');
        $to = $today->modify('+5 days')->format('Y-m-d');
        $stats = $this->requestJson('GET', "/api/v1/stats?period=custom&from=$from&to=$to", token: $this->tokenFor($me));

        self::assertResponseIsSuccessful();
        self::assertSame($today->format('Y-m-d'), $stats['to']);
        self::assertCount(3, $stats['reports_per_day'], 'no future days in the chart');
    }

    public function testRejectsInvalidCustomPeriods(): void
    {
        $token = $this->tokenFor($this->createUser());
        foreach ([
            'period=custom',
            'period=custom&from=2026-01-01',
            'period=custom&from=2026-02-30&to=2026-03-01',
            'period=custom&from=2026-03-02&to=2026-03-01',
            'period=custom&from=2024-01-01&to=2026-01-01',
            'period=custom&from='.(new \DateTimeImmutable('+2 days'))->format('Y-m-d').'&to='.(new \DateTimeImmutable('+3 days'))->format('Y-m-d'),
        ] as $query) {
            $this->requestJson('GET', "/api/v1/stats?$query", token: $token);
            self::assertResponseStatusCodeSame(400, $query);
        }
    }

    public function testRanksCharactersByBestiaryProgress(): void
    {
        $me = $this->createUser('me@example.com');
        $rival = $this->createUser('rival@example.com');
        $mine = $this->createCharacter($me, 'My Knight');
        $theirs = $this->createCharacter($rival, 'Rival Druid', 'Secura');
        $this->createCharacter($rival, 'Empty Alt');
        $monsters = [$this->createMonster('Dragon'), $this->createMonster('Hydra'), $this->createMonster('Behemoth')];
        foreach ($monsters as $monster) {
            $this->em->persist(new CharacterKilledMonster($theirs, $monster, new \DateTimeImmutable('-1 year')));
        }
        $this->em->persist(new CharacterKilledMonster($mine, $monsters[0]));
        $this->em->flush();

        // Migrations seed some creatures (e.g. the 15.40 Echo Wardens), so the total is whatever the table holds.
        $total = $this->em->getRepository(Monster::class)->count([]);

        $stats = $this->requestJson('GET', '/api/v1/stats?period=7d', token: $this->tokenFor($me));

        self::assertSame([
            ['rank' => 1, 'character' => 'Rival Druid', 'server_name' => 'Secura', 'killed' => 3, 'total' => $total, 'is_you' => false],
            ['rank' => 2, 'character' => 'My Knight', 'server_name' => 'Monza', 'killed' => 1, 'total' => $total, 'is_you' => true],
        ], $stats['bestiary_leaderboard'], 'all-time progress, whatever the period; characters with nothing marked are left out');
    }

    public function testListsRarestMonstersOfAllTime(): void
    {
        $me = $this->createUser('me@example.com');
        $knight = $this->createCharacter($me, 'My Knight');
        $this->spawn($me, 'Dragon', '-1 minute');
        $this->spawn($me, 'Dragon', '-2 days');
        $this->spawn($me, 'Behemoth', '-1 hour');
        $this->spawn($me, 'Hydra', '-60 days');
        $this->createMonster('Aaa Unseen');
        $this->em->persist(new CharacterKilledMonster($knight, $this->monsters['Dragon']));
        $this->em->flush();
        $total = $this->em->getRepository(Monster::class)->count([]);

        $stats = $this->requestJson('GET', '/api/v1/stats?period=7d', token: $this->tokenFor($me));

        self::assertSame([
            ['label' => 'Hydra', 'count' => 1, 'unclaimed' => true],
            ['label' => 'Behemoth', 'count' => 1, 'unclaimed' => true],
            ['label' => 'Dragon', 'count' => 2, 'unclaimed' => false],
        ], $stats['rarest_monsters']['rows'], 'all time; among equals the longest unseen comes first');
        self::assertCount($total - 3, $stats['rarest_monsters']['never_reported']);
        self::assertContains('Aaa Unseen', $stats['rarest_monsters']['never_reported']);
        self::assertNotContains('Hydra', $stats['rarest_monsters']['never_reported'], 'reported long ago is still reported');
    }

    public function testRejectsUnknownPeriodAndAnonymousUsers(): void
    {
        $this->requestJson('GET', '/api/v1/stats?period=year', token: $this->tokenFor($this->createUser()));
        self::assertResponseStatusCodeSame(400);

        $this->requestJson('GET', '/api/v1/stats');
        self::assertResponseStatusCodeSame(401);
    }
}
