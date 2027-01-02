<?php

namespace App\Service;

use App\Entity\User;
use App\Repository\CharacterKilledMonsterRepository;
use App\Repository\CharacterRepository;
use App\Repository\MonsterRepository;
use App\Repository\UserRepository;
use App\Repository\WardenSpawnRepository;
use Psr\Clock\ClockInterface;

/**
 * Read-only aggregates for the Stats tab: report activity, the reporter leaderboard and
 * the current player's own numbers. The queries live in the repositories.
 */
final readonly class StatsService
{
    /** Preset periods (days back, null: all time); a custom range is a StatsWindow too. */
    public const PERIODS = ['7d' => 7, '30d' => 30, 'all' => null];
    private const TOP = 10;

    public function __construct(
        private WardenSpawnRepository $spawns,
        private MonsterRepository $monsters,
        private UserRepository $users,
        private CharacterRepository $characters,
        private CharacterKilledMonsterRepository $kills,
        private ClockInterface $clock,
        private ReportScoring $scoring,
    ) {
    }

    /**
     * @return array<string, mixed>
     */
    public function build(StatsWindow $window, User $viewer): array
    {
        $now = $this->clock->now();
        $period = $window->period;
        $chartFrom = $window->chartFrom;
        $chartTo = $window->chartTo;

        $leaderboard = $this->leaderboard($window);
        $mine = array_values(array_filter($leaderboard, static fn (array $row) => $row['user_id'] === $viewer->getId()))[0] ?? null;
        $points = $this->pointsLeaderboard($window->since, $window->until);
        $myPoints = array_values(array_filter($points, static fn (array $row) => $row['user_id'] === $viewer->getId()))[0] ?? null;

        return [
            'period' => $period,
            'from' => $window->isCustom() ? $chartFrom->format('Y-m-d') : null,
            'to' => $window->isCustom() ? $chartTo->format('Y-m-d') : null,
            'totals' => $this->spawns->totalsBetween($window->since, $window->until) + ['active_now' => $this->spawns->countActive($now)],
            'reports_per_day' => $this->spawns->countPerDay($chartFrom, $chartTo),
            'top_monsters' => $this->spawns->topMonsters($window->since, $window->until, self::TOP),
            'rarest_monsters' => $this->rarestMonsters(),
            'top_cities' => $this->spawns->topCities($window->since, $window->until, self::TOP),
            'leaderboard' => array_map(
                static fn (array $row) => [
                    'rank' => $row['rank'],
                    'player' => $row['player'],
                    'reports' => $row['reports'],
                    'is_you' => $row['user_id'] === $viewer->getId(),
                ],
                \array_slice($leaderboard, 0, self::TOP),
            ),
            'points_leaderboard' => array_map(
                static fn (array $row) => [
                    'rank' => $row['rank'],
                    'player' => $row['player'],
                    'points' => $row['points'],
                    'is_you' => $row['user_id'] === $viewer->getId(),
                ],
                \array_slice($points, 0, self::TOP),
            ),
            'bestiary_leaderboard' => $this->bestiaryLeaderboard($viewer),
            'you' => [
                'reports' => $mine['reports'] ?? 0,
                'rank' => $mine['rank'] ?? null,
                'points' => $myPoints['points'] ?? 0,
                'points_rank' => $myPoints['rank'] ?? null,
                'reporters' => \count($leaderboard),
                'reports_all_time' => $this->spawns->count(['reportedBy' => $viewer]),
                'characters' => $this->bestiaryProgress($viewer),
            ],
        ];
    }

    /**
     * Monsters with the fewest reports, all time: in a short period nearly everything has one
     * report or none, which says nothing about rarity. Among equals, the longest unseen first.
     * Never reported ones are listed apart, by name. `unclaimed`: no character has it marked
     * in the bestiary.
     *
     * @return array{rows: list<array{label: string, count: int, unclaimed: bool}>, never_reported: list<string>}
     */
    private function rarestMonsters(): array
    {
        return [
            'rows' => $this->spawns->rarestMonsters(self::TOP),
            'never_reported' => $this->monsters->findNeverReportedNames(),
        ];
    }

    /**
     * Every reporter in the period, ranked (ties share a rank).
     *
     * @return list<array{user_id: int, player: string, reports: int, rank: int}>
     */
    private function leaderboard(StatsWindow $window): array
    {
        return array_map(static fn (array $r) => [
            'user_id' => $r['user_id'],
            'player' => self::publicName($r['discord_username'], $r['email']),
            'reports' => $r['reports'],
            'rank' => $r['rank'],
        ], $this->spawns->reporterRanking($window->since, $window->until));
    }

    /**
     * Players ranked by points (counted reports, see ReportScoring) made in [$since, $until).
     *
     * @return list<array{user_id: int, player: string, points: int, rank: int}>
     */
    public function pointsLeaderboard(\DateTimeImmutable $since, \DateTimeImmutable $until): array
    {
        $ranking = $this->scoring->ranking($since, $until);
        if ([] === $ranking) {
            return [];
        }
        $names = [];
        foreach ($this->users->findNameFields(array_column($ranking, 'user_id')) as $row) {
            $names[$row['id']] = self::publicName($row['discordUsername'], $row['email']);
        }

        return array_map(static fn (array $row) => $row + ['player' => $names[$row['user_id']] ?? 'Player'], $ranking);
    }

    /**
     * Name shown to other players: the Discord name, otherwise only the start of the
     * e-mail's local part - full addresses are never exposed in the leaderboard.
     */
    public static function publicName(?string $discordUsername, ?string $email): string
    {
        if (null !== $discordUsername && '' !== $discordUsername) {
            return $discordUsername;
        }
        if (null === $email || '' === $email) {
            return 'Player';
        }

        return mb_substr(strstr($email, '@', true) ?: $email, 0, 2).'…';
    }

    /**
     * Characters with the most monsters marked in the bestiary, all time (the bestiary
     * only grows, and bulk marking would make a per-period count meaningless). Ties share
     * a rank; characters with nothing marked are left out.
     *
     * @return list<array{rank: int, character: string, server_name: string, killed: int, total: int, is_you: bool}>
     */
    private function bestiaryLeaderboard(User $viewer): array
    {
        $total = $this->monsters->count([]);

        return array_map(static fn (array $r) => [
            'rank' => $r['rank'],
            'character' => $r['character'],
            'server_name' => $r['server_name'],
            'killed' => $r['killed'],
            'total' => $total,
            'is_you' => $r['user_id'] === $viewer->getId(),
        ], $this->kills->characterRanking(self::TOP));
    }

    /**
     * @return list<array{name: string, server_name: string, killed: int, total: int}>
     */
    private function bestiaryProgress(User $viewer): array
    {
        $total = $this->monsters->count([]);

        return array_map(static fn (array $r) => $r + ['total' => $total], $this->characters->bestiaryProgressOf($viewer));
    }
}
