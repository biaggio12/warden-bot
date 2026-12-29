<?php

namespace App\Repository;

use App\Entity\BossSpawn;
use App\Entity\User;
use App\Enum\WardenSpawnStatus;
use Doctrine\Bundle\DoctrineBundle\Repository\ServiceEntityRepository;
use Doctrine\Persistence\ManagerRegistry;
use Symfony\Component\Uid\Uuid;

/**
 * @extends ServiceEntityRepository<BossSpawn>
 */
class BossSpawnRepository extends ServiceEntityRepository
{
    public function __construct(ManagerRegistry $registry)
    {
        parent::__construct($registry, BossSpawn::class);
    }

    public function findByIdString(string $id): ?BossSpawn
    {
        return Uuid::isValid($id) ? $this->find(Uuid::fromString($id)) : null;
    }

    /** @return list<BossSpawn> newest first */
    public function findActive(?string $serverName, \DateTimeImmutable $now): array
    {
        $qb = $this->createQueryBuilder('s')
            ->addSelect('b')
            ->join('s.boss', 'b')
            ->where('s.status = :status')
            ->andWhere('s.expiresAt > :now')
            ->setParameter('status', WardenSpawnStatus::Active)
            ->setParameter('now', $now)
            ->orderBy('s.createdAt', 'DESC');
        if (null !== $serverName) {
            $qb->andWhere('s.serverName = :server')->setParameter('server', $serverName);
        }

        return $qb->getQuery()->getResult();
    }

    /** @return list<BossSpawn> the player's reports since `$since`, newest first */
    public function findRecentOf(User $reporter, \DateTimeImmutable $since): array
    {
        return $this->createQueryBuilder('s')
            ->addSelect('b')
            ->join('s.boss', 'b')
            ->where('s.reportedBy = :reporter')
            ->andWhere('s.createdAt > :since')
            ->setParameter('reporter', $reporter)
            ->setParameter('since', $since)
            ->orderBy('s.createdAt', 'DESC')
            ->getQuery()
            ->getResult();
    }

    /**
     * When the player's boss reports since `$since` were made, oldest first (for the report limit).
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
     * Flips every overdue report to EXPIRED in one atomic UPDATE, see WardenSpawnRepository.
     *
     * @return list<array{id: string, server_name: string}>
     */
    public function expireOverdue(\DateTimeImmutable $now): array
    {
        $rows = $this->getEntityManager()->getConnection()->fetchAllAssociative(
            'UPDATE boss_spawns SET status = :expired
             WHERE status = :active AND expires_at < :now
             RETURNING id, server_name',
            [
                'expired' => WardenSpawnStatus::Expired->value,
                'active' => WardenSpawnStatus::Active->value,
                'now' => $now->format('Y-m-d H:i:s'),
            ],
        );

        return array_map(static fn (array $row): array => ['id' => (string) $row['id'], 'server_name' => (string) $row['server_name']], $rows);
    }
}
