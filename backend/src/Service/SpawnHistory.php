<?php

namespace App\Service;

use App\Enum\AlertKind;
use App\Http\DateWindow;
use App\Http\Json;
use Doctrine\DBAL\ArrayParameterType;
use Doctrine\DBAL\Connection;
use Psr\Clock\ClockInterface;

/**
 * Past reports: the History tab (newest first, page by page) and the bot's daily,
 * weekly and monthly summaries per world. A report still ACTIVE after its time is
 * shown as EXPIRED, as the expiry worker would leave it.
 */
final readonly class SpawnHistory
{
    public const PAGE = 30;
    private const SUMMARY_TOP = 5;

    public function __construct(
        private Connection $db,
        private ClockInterface $clock,
        private PlayerNames $names,
    ) {
    }

    /**
     * One page of reports, newest first; `$before` is the id of the last report of the
     * previous page (ids are UUIDv7, so they sort by time). `$reporterId` keeps one player's
     * reports, `$window` those made in its dates. For bosses `$monsterId` is the boss, the
     * list is under `boss_spawns`, and `on_site` / `on_my_way` name the players instead of the
     * count in `responded` (0).
     *
     * @return array<string, mixed> `warden_spawns` (or `boss_spawns`) and `next_before`
     */
    public function page(?string $serverName, ?int $monsterId, ?string $before, ?int $reporterId = null, ?DateWindow $window = null, int $limit = self::PAGE, AlertKind $kind = AlertKind::Warden): array
    {
        $where = ['1 = 1'];
        $params = ['now' => $this->now()];
        if (null !== $serverName) {
            $where[] = 'LOWER(s.server_name) = LOWER(:server)';
            $params['server'] = $serverName;
        }
        if (null !== $monsterId) {
            $where[] = 'm.id = :monster';
            $params['monster'] = $monsterId;
        }
        if (null !== $before) {
            $where[] = 's.id < :before';
            $params['before'] = $before;
        }
        if (null !== $reporterId) {
            $where[] = 's.reported_by_user_id = :reporter';
            $params['reporter'] = $reporterId;
        }
        if (null !== $window) {
            [$windowWhere, $windowParams] = $window->sql('s.created_at');
            $where = [...$where, ...$windowWhere];
            $params += $windowParams;
        }

        $responded = AlertKind::Boss === $kind ? '0' : '(SELECT COUNT(DISTINCT p.player) FROM (
                        SELECT json_array_elements_text(wp.on_my_way) AS player FROM warden_spawn_presence wp WHERE wp.spawn_id = s.id
                        UNION SELECT json_array_elements_text(wp.on_site) FROM warden_spawn_presence wp WHERE wp.spawn_id = s.id
                    ) p)';
        // A boss may be reported without an account.
        $discordName = AlertKind::Boss === $kind ? 'COALESCE(s.guest_discord_name, u.discord_username)' : 'u.discord_username';
        $rows = $this->db->fetchAllAssociative(
            "SELECT s.id, s.server_name, {$kind->citySql()} AS city, {$kind->locationSql()} AS location_description, s.created_at, s.expires_at, s.reported_by_user_id,
                    CASE WHEN s.status = 'ACTIVE' AND s.expires_at <= :now THEN 'EXPIRED' ELSE s.status END AS status,
                    m.id AS monster_id, m.name AS monster_name, m.image_url,
                    $discordName AS discord_username,
                    $responded AS responded
             FROM {$kind->reportsTable()} s
             {$kind->creatureJoin()}
             LEFT JOIN users u ON u.id = s.reported_by_user_id
             WHERE ".implode(' AND ', $where).'
             ORDER BY s.id DESC
             LIMIT '.($limit + 1),
            $params,
        );

        $more = \count($rows) > $limit;
        $rows = \array_slice($rows, 0, $limit);
        $names = $this->characterNames(array_column($rows, 'reported_by_user_id'));
        $present = AlertKind::Boss === $kind ? $this->bossPresence($rows) : [];

        return [
            $kind->reportsTable() => array_map(static fn (array $r): array => [
                'id' => (string) $r['id'],
                'monster' => ['id' => (int) $r['monster_id'], 'name' => (string) $r['monster_name'], 'image_url' => $r['image_url']],
                'server_name' => (string) $r['server_name'],
                'city' => $r['city'],
                'location_description' => (string) $r['location_description'],
                'reported_by' => [
                    'characters' => $names[$r['reported_by_user_id'].'|'.strtolower((string) $r['server_name'])] ?? [],
                    'discord_name' => $r['discord_username'],
                ],
                'status' => (string) $r['status'],
                'responded' => (int) $r['responded'],
                'created_at' => self::iso($r['created_at']),
                'expires_at' => self::iso($r['expires_at']),
            ] + ($present[(string) $r['id']] ?? []), $rows),
            'next_before' => $more ? (string) end($rows)['id'] : null,
        ];
    }

    /**
     * Every player with at least one report, by name.
     *
     * @return list<array{id: int, name: string}>
     */
    public function reporters(AlertKind $kind = AlertKind::Warden): array
    {
        $ids = $this->db->fetchFirstColumn(
            "SELECT DISTINCT s.reported_by_user_id FROM {$kind->reportsTable()} s JOIN users u ON u.id = s.reported_by_user_id",
        );
        $list = [];
        foreach ($this->names->of($ids) as $id => $name) {
            $list[] = ['id' => $id, 'name' => $name];
        }
        usort($list, static fn (array $a, array $b): int => strcasecmp($a['name'], $b['name']) ?: $a['id'] <=> $b['id']);

        return $list;
    }

    /**
     * What happened on each world from `$since` up to `$until`, for the bot's summaries.
     * Worlds without reports are left out.
     *
     * @return list<array{
     *     server_name: string, reports: int, killed: int, expired: int, active: int, responded: int,
     *     monsters: list<array{name: string, reports: int}>,
     *     reporters: list<array{name: string, reports: int}>
     * }>
     */
    public function summary(\DateTimeImmutable $since, \DateTimeImmutable $until): array
    {
        $utc = new \DateTimeZone('UTC');
        $params = [
            'since' => $since->setTimezone($utc)->format('Y-m-d H:i:s'),
            'until' => $until->setTimezone($utc)->format('Y-m-d H:i:s'),
            'now' => $this->now(),
        ];
        $window = 's.created_at >= :since AND s.created_at < :until';

        $worlds = $this->db->fetchAllAssociative(
            "SELECT s.server_name,
                    COUNT(*) AS reports,
                    COUNT(*) FILTER (WHERE s.status = 'KILLED') AS killed,
                    COUNT(*) FILTER (WHERE s.status = 'EXPIRED' OR (s.status = 'ACTIVE' AND s.expires_at <= :now)) AS expired,
                    COUNT(*) FILTER (WHERE s.status = 'ACTIVE' AND s.expires_at > :now) AS active
             FROM warden_spawns s WHERE $window
             GROUP BY s.server_name ORDER BY reports DESC, s.server_name",
            $params,
        );
        $responded = $this->db->fetchAllKeyValue(
            "SELECT p.server_name, COUNT(DISTINCT p.player) FROM (
                SELECT s.server_name, json_array_elements_text(wp.on_my_way) AS player
                FROM warden_spawn_presence wp JOIN warden_spawns s ON s.id = wp.spawn_id WHERE $window
                UNION
                SELECT s.server_name, json_array_elements_text(wp.on_site)
                FROM warden_spawn_presence wp JOIN warden_spawns s ON s.id = wp.spawn_id WHERE $window
             ) p GROUP BY p.server_name",
            $params,
        );
        $monsters = $this->db->fetchAllAssociative(
            "SELECT s.server_name, m.name, COUNT(*) AS reports
             FROM warden_spawns s JOIN monsters m ON m.id = s.monster_id WHERE $window
             GROUP BY s.server_name, m.name ORDER BY reports DESC, m.name",
            $params,
        );
        // The reporter as players know them: a character on that world, else the Discord name.
        $reporters = $this->db->fetchAllAssociative(
            "SELECT s.server_name, COALESCE(
                        (SELECT c.name FROM characters c WHERE c.user_id = s.reported_by_user_id AND LOWER(c.server_name) = LOWER(s.server_name) ORDER BY c.name LIMIT 1),
                        u.discord_username, 'deleted account') AS name,
                    COUNT(*) AS reports
             FROM warden_spawns s LEFT JOIN users u ON u.id = s.reported_by_user_id WHERE $window
             GROUP BY s.server_name, s.reported_by_user_id, u.discord_username ORDER BY reports DESC, name",
            $params,
        );

        return array_map(static function (array $w) use ($responded, $monsters, $reporters): array {
            $of = static fn (array $rows): array => \array_slice(array_values(array_map(
                static fn (array $r): array => ['name' => (string) $r['name'], 'reports' => (int) $r['reports']],
                array_filter($rows, static fn (array $r): bool => $r['server_name'] === $w['server_name']),
            )), 0, self::SUMMARY_TOP);

            return [
                'server_name' => (string) $w['server_name'],
                'reports' => (int) $w['reports'],
                'killed' => (int) $w['killed'],
                'expired' => (int) $w['expired'],
                'active' => (int) $w['active'],
                'responded' => (int) ($responded[$w['server_name']] ?? 0),
                'monsters' => $of($monsters),
                'reporters' => $of($reporters),
            ];
        }, $worlds);
    }

    /**
     * Who clicked [On site] and [OMW] on the reports' alerts, per report id; a player on
     * several alerts is named once, on site if any of them says so. Named like the reporter:
     * by account, else by the Discord name the bot saw.
     *
     * @param list<array<string, mixed>> $rows
     *
     * @return array<string, array{on_site: list<array{characters: list<string>, discord_name: ?string}>, on_my_way: list<array{characters: list<string>, discord_name: ?string}>}>
     */
    private function bossPresence(array $rows): array
    {
        $lists = [];
        foreach ($rows as $r) {
            $lists[(string) $r['id']] = ['world' => strtolower((string) $r['server_name']), 'on_site' => [], 'on_my_way' => []];
        }
        if ([] === $lists) {
            return [];
        }
        $discordNames = [];
        foreach ($this->db->fetchAllAssociative(
            'SELECT spawn_id, on_my_way, on_site, names FROM boss_spawn_presence WHERE spawn_id IN (:ids) ORDER BY spawn_id, message_id',
            ['ids' => array_keys($lists)],
            ['ids' => ArrayParameterType::STRING],
        ) as $p) {
            foreach (['on_site', 'on_my_way'] as $list) {
                array_push($lists[(string) $p['spawn_id']][$list], ...json_decode((string) $p[$list], true));
            }
            $discordNames += json_decode((string) $p['names'], true);
        }
        $ids = array_merge(...array_map(static fn (array $l): array => [...$l['on_site'], ...$l['on_my_way']], array_values($lists)));
        $accounts = [] === $ids ? [] : array_column($this->db->fetchAllAssociative(
            'SELECT id, discord_user_id, discord_username FROM users WHERE discord_user_id IN (:ids)',
            ['ids' => array_values(array_unique($ids))],
            ['ids' => ArrayParameterType::STRING],
        ), null, 'discord_user_id');
        $characters = $this->characterNames(array_column($accounts, 'id'));

        return array_map(static function (array $l) use ($discordNames, $accounts, $characters): array {
            $name = static fn (string $id): array => [
                'characters' => $characters[($accounts[$id]['id'] ?? '').'|'.$l['world']] ?? [],
                'discord_name' => $accounts[$id]['discord_username'] ?? $discordNames[$id] ?? null,
            ];
            $onSite = array_values(array_unique($l['on_site']));

            return [
                'on_site' => array_map($name, $onSite),
                'on_my_way' => array_map($name, array_values(array_diff(array_unique($l['on_my_way']), $onSite))),
            ];
        }, $lists);
    }

    /**
     * The players' characters per world (at most 3), keyed "userId|world".
     *
     * @param list<int|string|null> $userIds
     *
     * @return array<string, list<string>>
     */
    private function characterNames(array $userIds): array
    {
        $users = array_values(array_unique(array_filter($userIds)));
        if ([] === $users) {
            return [];
        }
        $names = [];
        foreach ($this->db->fetchAllAssociative(
            'SELECT user_id, server_name, name FROM characters WHERE user_id IN (:users) ORDER BY name',
            ['users' => $users],
            ['users' => ArrayParameterType::INTEGER],
        ) as $c) {
            $key = $c['user_id'].'|'.strtolower((string) $c['server_name']);
            if (\count($names[$key] ?? []) < 3) {
                $names[$key][] = (string) $c['name'];
            }
        }

        return $names;
    }

    private function now(): string
    {
        return $this->clock->now()->setTimezone(new \DateTimeZone('UTC'))->format('Y-m-d H:i:s');
    }

    private static function iso(mixed $databaseTime): string
    {
        return Json::date(new \DateTimeImmutable((string) $databaseTime, new \DateTimeZone('UTC')));
    }
}
