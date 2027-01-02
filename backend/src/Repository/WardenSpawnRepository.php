<?php

namespace App\Repository;

use App\Entity\User;
use App\Entity\WardenSpawn;
use App\Enum\WardenSpawnStatus;
use Doctrine\Bundle\DoctrineBundle\Repository\ServiceEntityRepository;
use Doctrine\DBAL\ParameterType;
use Doctrine\ORM\QueryBuilder;
use Doctrine\Persistence\ManagerRegistry;
use Symfony\Component\Uid\Uuid;

/**
 * @extends ServiceEntityRepository<WardenSpawn>
 */
class WardenSpawnRepository extends ServiceEntityRepository
{
    public function __construct(ManagerRegistry $registry)
    {
        parent::__construct($registry, WardenSpawn::class);
    }

    public function findByIdString(string $id): ?WardenSpawn
    {
        if (!Uuid::isValid($id)) {
            return null;
        }

        return $this->find(Uuid::fromString($id));
    }

    /**
     * @return list<WardenSpawn>
     */
    public function findActive(?string $serverName, \DateTimeImmutable $now): array
    {
        $qb = $this->createQueryBuilder('s')
            ->addSelect('m')
            ->join('s.monster', 'm')
            ->where('s.status = :status')
            ->andWhere('s.expiresAt > :now')
            ->setParameter('status', WardenSpawnStatus::Active)
            ->setParameter('now', $now)
            ->orderBy('s.expiresAt', 'ASC');

        if (null !== $serverName) {
            $qb->andWhere('s.serverName = :server')->setParameter('server', $serverName);
        }

        return $qb->getQuery()->getResult();
    }

    /**
     * When the player's reports since `$since` were made, oldest first (for the report limit).
     *
     * @return list<\DateTimeImmutable>
     */
    public function reportTimesSince(User $reporter, \DateTimeImmutable $since): array
    {
        $rows = $this->createQueryBuilder('s')
            ->select('s.createdAt')
            ->where('s.reportedBy = :reporter')
            ->andWhere('s.createdAt > :since')
            ->setParameter('reporter', $reporter)
            ->setParameter('since', $since)
            ->orderBy('s.createdAt', 'ASC')
            ->getQuery()
            ->getArrayResult();

        return array_map(static fn (array $row): \DateTimeImmutable => $row['createdAt'], $rows);
    }

    /**
     * Flips every overdue ACTIVE spawn to EXPIRED in a single UPDATE and returns what changed.
     * UPDATE ... RETURNING keeps it atomic, so two workers can never expire the same row twice.
     *
     * @return list<array{id: string, monster_id: int, server_name: string, expires_at: string}>
     */
    public function expireOverdue(\DateTimeImmutable $now): array
    {
        $rows = $this->getEntityManager()->getConnection()->fetchAllAssociative(
            'UPDATE warden_spawns SET status = :expired
             WHERE status = :active AND expires_at < :now
             RETURNING id, monster_id, server_name, expires_at',
            [
                'expired' => WardenSpawnStatus::Expired->value,
                'active' => WardenSpawnStatus::Active->value,
                'now' => $now->format('Y-m-d H:i:s'),
            ],
        );

        return array_map(static fn (array $row): array => [
            'id' => (string) $row['id'],
            'monster_id' => (int) $row['monster_id'],
            'server_name' => (string) $row['server_name'],
            'expires_at' => (string) $row['expires_at'],
        ], $rows);
    }

    /**
     * Report activity in [$since, $until).
     *
     * @return array{reports: int, reporters: int, monsters: int}
     */
    public function totalsBetween(\DateTimeImmutable $since, \DateTimeImmutable $until): array
    {
        $row = $this->createBetweenQueryBuilder($since, $until)
            ->select('COUNT(s.id) AS reports, COUNT(DISTINCT s.reportedBy) AS reporters, COUNT(DISTINCT s.monster) AS monsters')
            ->getQuery()
            ->getSingleResult();

        return array_map('intval', $row);
    }

    public function countActive(\DateTimeImmutable $now): int
    {
        return (int) $this->createQueryBuilder('s')
            ->select('COUNT(s.id)')
            ->where('s.status = :status')
            ->andWhere('s.expiresAt > :now')
            ->setParameter('status', WardenSpawnStatus::Active)
            ->setParameter('now', $now)
            ->getQuery()
            ->getSingleScalarResult();
    }

    /**
     * One row per day (UTC), including days without reports.
     *
     * @return list<array{date: string, count: int}>
     */
    public function countPerDay(\DateTimeImmutable $from, \DateTimeImmutable $to): array
    {
        $rows = $this->getEntityManager()->getConnection()->fetchAllAssociative(
            "SELECT TO_CHAR(d.day, 'YYYY-MM-DD') AS date, COUNT(s.id) AS count
             FROM generate_series(CAST(:from AS date), CAST(:to AS date), interval '1 day') AS d(day)
             LEFT JOIN warden_spawns s ON s.created_at >= d.day AND s.created_at < d.day + interval '1 day'
             GROUP BY d.day ORDER BY d.day",
            [
                'from' => $from->format('Y-m-d'),
                'to' => $to->format('Y-m-d'),
            ],
        );

        return array_map(static fn (array $r): array => ['date' => (string) $r['date'], 'count' => (int) $r['count']], $rows);
    }

    /**
     * Monsters with the most reports in [$since, $until).
     *
     * @return list<array{label: string, count: int}>
     */
    public function topMonsters(\DateTimeImmutable $since, \DateTimeImmutable $until, int $limit): array
    {
        $qb = $this->createBetweenQueryBuilder($since, $until)->join('s.monster', 'm');

        return $this->topBy($qb, 'm.name', $limit);
    }

    /**
     * Cities with the most reports in [$since, $until); reports without a city are left out.
     *
     * @return list<array{label: string, count: int}>
     */
    public function topCities(\DateTimeImmutable $since, \DateTimeImmutable $until, int $limit): array
    {
        $qb = $this->createBetweenQueryBuilder($since, $until)->andWhere('s.city IS NOT NULL');

        return $this->topBy($qb, 's.city', $limit);
    }

    /**
     * Reported monsters with the fewest reports, all time; among equals, the longest unseen
     * first. `unclaimed`: no character has it marked in the bestiary.
     *
     * @return list<array{label: string, count: int, unclaimed: bool}>
     */
    public function rarestMonsters(int $limit): array
    {
        $rows = $this->getEntityManager()->getConnection()->fetchAllAssociative(
            'SELECT m.name AS label, COUNT(*) AS count,
                    NOT EXISTS (SELECT 1 FROM character_killed_monsters k WHERE k.monster_id = m.id) AS unclaimed
             FROM warden_spawns s JOIN monsters m ON m.id = s.monster_id
             GROUP BY m.id, m.name ORDER BY count ASC, MAX(s.created_at) ASC, label ASC LIMIT :limit',
            ['limit' => $limit],
            ['limit' => ParameterType::INTEGER],
        );

        return array_map(static fn (array $r): array => [
            'label' => (string) $r['label'],
            'count' => (int) $r['count'],
            'unclaimed' => (bool) $r['unclaimed'],
        ], $rows);
    }

    /**
     * Every reporter in [$since, $until), ranked by number of reports (ties share a rank).
     *
     * @return list<array{user_id: int, email: string|null, discord_username: string|null, reports: int, rank: int}>
     */
    public function reporterRanking(\DateTimeImmutable $since, \DateTimeImmutable $until): array
    {
        $utc = new \DateTimeZone('UTC');
        $rows = $this->getEntityManager()->getConnection()->fetchAllAssociative(
            'SELECT u.id AS user_id, u.email, u.discord_username, COUNT(*) AS reports,
                    RANK() OVER (ORDER BY COUNT(*) DESC) AS rank
             FROM warden_spawns s JOIN users u ON u.id = s.reported_by_user_id
             WHERE s.created_at >= :since AND s.created_at < :until
             GROUP BY u.id ORDER BY reports DESC, u.id ASC',
            [
                'since' => $since->setTimezone($utc)->format('Y-m-d H:i:s'),
                'until' => $until->setTimezone($utc)->format('Y-m-d H:i:s'),
            ],
        );

        return array_map(static fn (array $r): array => [
            'user_id' => (int) $r['user_id'],
            'email' => $r['email'],
            'discord_username' => $r['discord_username'],
            'reports' => (int) $r['reports'],
            'rank' => (int) $r['rank'],
        ], $rows);
    }

    /** Reports made in [$since, $until); created_at is stored in UTC. */
    private function createBetweenQueryBuilder(\DateTimeImmutable $since, \DateTimeImmutable $until): QueryBuilder
    {
        $utc = new \DateTimeZone('UTC');

        return $this->createQueryBuilder('s')
            ->where('s.createdAt >= :since')
            ->andWhere('s.createdAt < :until')
            ->setParameter('since', $since->setTimezone($utc))
            ->setParameter('until', $until->setTimezone($utc));
    }

    /**
     * @return list<array{label: string, count: int}>
     */
    private function topBy(QueryBuilder $qb, string $field, int $limit): array
    {
        $rows = $qb->select($field.' AS label, COUNT(s.id) AS reports')
            ->groupBy($field)
            ->orderBy('reports', 'DESC')
            ->addOrderBy('label', 'ASC')
            ->setMaxResults($limit)
            ->getQuery()
            ->getArrayResult();

        return array_map(static fn (array $r): array => ['label' => (string) $r['label'], 'count' => (int) $r['reports']], $rows);
    }
}
