<?php

namespace App\Service;

use App\Entity\User;
use Doctrine\DBAL\Connection;
use Psr\Clock\ClockInterface;

/** Aggregates for the Nemesis side of the Stats tab. Boss reports earn no points, so there are none here. */
final readonly class BossStats
{
    private const TOP = 10;

    public function __construct(
        private Connection $db,
        private ClockInterface $clock,
    ) {
    }

    /** @return array<string, mixed> */
    public function build(StatsWindow $window, User $viewer): array
    {
        $utc = new \DateTimeZone('UTC');
        $now = $this->clock->now()->setTimezone($utc);
        $range = ['since' => $window->since->setTimezone($utc)->format('Y-m-d H:i:s'), 'until' => $window->until->setTimezone($utc)->format('Y-m-d H:i:s')];

        $totals = $this->db->fetchAssociative(
            "SELECT COUNT(*) AS reports, COUNT(*) FILTER (WHERE status = 'KILLED') AS killed FROM boss_spawns WHERE created_at >= :since AND created_at < :until",
            $range,
        );
        $leaderboard = $this->leaderboard($range, (int) $viewer->getId());
        $mine = array_values(array_filter($leaderboard, static fn (array $row): bool => $row['is_you']))[0] ?? null;

        return [
            'period' => $window->period,
            // The window of a custom period; null otherwise.
            'from' => $window->isCustom() ? $window->chartFrom->format('Y-m-d') : null,
            'to' => $window->isCustom() ? $window->chartTo->format('Y-m-d') : null,
            'totals' => [
                'reports' => (int) $totals['reports'],
                'killed' => (int) $totals['killed'],
                'active_now' => (int) $this->db->fetchOne(
                    "SELECT COUNT(*) FROM boss_spawns WHERE status = 'ACTIVE' AND expires_at > :now",
                    ['now' => $now->format('Y-m-d H:i:s')],
                ),
            ],
            // One row per day (UTC), including days without reports.
            'reports_per_day' => array_map(static fn (array $r): array => ['date' => (string) $r['date'], 'count' => (int) $r['count']], $this->db->fetchAllAssociative(
                "SELECT TO_CHAR(d.day, 'YYYY-MM-DD') AS date, COUNT(s.id) AS count
                 FROM generate_series(CAST(:from AS date), CAST(:to AS date), interval '1 day') AS d(day)
                 LEFT JOIN boss_spawns s ON s.created_at >= d.day AND s.created_at < d.day + interval '1 day'
                 GROUP BY d.day ORDER BY d.day",
                ['from' => $window->chartFrom->format('Y-m-d'), 'to' => $window->chartTo->format('Y-m-d')],
            )),
            'top_bosses' => $this->top('b.name', $range),
            'top_worlds' => $this->top('s.server_name', $range),
            'leaderboard' => \array_slice($leaderboard, 0, self::TOP),
            'you' => [
                'reports' => $mine['reports'] ?? 0,
                'rank' => $mine['rank'] ?? null,
                'reporters' => \count($leaderboard),
            ],
        ];
    }

    /**
     * @param array{since: string, until: string} $range
     *
     * @return list<array{label: string, count: int}>
     */
    private function top(string $label, array $range): array
    {
        return array_map(static fn (array $r): array => ['label' => (string) $r['label'], 'count' => (int) $r['count']], $this->db->fetchAllAssociative(
            "SELECT $label AS label, COUNT(*) AS count FROM boss_spawns s JOIN bosses b ON b.id = s.boss_id
             WHERE s.created_at >= :since AND s.created_at < :until GROUP BY $label ORDER BY count DESC, label LIMIT ".self::TOP,
            $range,
        ));
    }

    /**
     * Every reporter in the period, ranked (ties share a rank); those without an account by
     * their latest Discord name.
     *
     * @param array{since: string, until: string} $range
     *
     * @return list<array{rank: int, player: string, reports: int, is_you: bool}>
     */
    private function leaderboard(array $range, int $viewerId): array
    {
        return array_map(static fn (array $r): array => [
            'rank' => (int) $r['rank'],
            'player' => StatsService::publicName($r['discord_username'], $r['email']),
            'reports' => (int) $r['reports'],
            'is_you' => (int) $r['id'] === $viewerId,
        ], $this->db->fetchAllAssociative(
            'SELECT u.id, u.email, COALESCE(u.discord_username, (ARRAY_AGG(s.guest_discord_name ORDER BY s.created_at DESC))[1]) AS discord_username, COUNT(*) AS reports, RANK() OVER (ORDER BY COUNT(*) DESC) AS rank
             FROM boss_spawns s LEFT JOIN users u ON u.id = s.reported_by_user_id
             WHERE s.created_at >= :since AND s.created_at < :until AND (u.id IS NOT NULL OR s.guest_discord_user_id IS NOT NULL)
             GROUP BY u.id, s.guest_discord_user_id ORDER BY reports DESC, u.id, s.guest_discord_user_id',
            $range,
        ));
    }
}
