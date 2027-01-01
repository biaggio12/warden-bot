<?php

namespace App\Repository;

use App\Entity\BossSpawn;
use App\Entity\User;
use App\Enum\WardenSpawnStatus;
use Doctrine\Bundle\DoctrineBundle\Repository\ServiceEntityRepository;
use Doctrine\ORM\QueryBuilder;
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

    /**
     * @param User|string $reporter the Discord user id of a player without an account
     *
     * @return list<BossSpawn> the player's reports since `$since`, newest first
     */
    public function findRecentOf(User|string $reporter, \DateTimeImmutable $since): array
    {
        return $this->since($reporter, $since)
            ->addSelect('b')
            ->join('s.boss', 'b')
            ->orderBy('s.createdAt', 'DESC')
            ->getQuery()
            ->getResult();
    }

    /** How many bosses the player has reported since `$since` (for the report limit). */
    public function countSince(User|string $reporter, \DateTimeImmutable $since): int
    {
        return (int) $this->since($reporter, $since)->select('COUNT(s.id)')->getQuery()->getSingleScalarResult();
    }

    private function since(User|string $reporter, \DateTimeImmutable $since): QueryBuilder
    {
        return $this->createQueryBuilder('s')
            ->where($reporter instanceof User ? 's.reportedBy = :reporter' : 's.guestDiscordUserId = :reporter')
            ->andWhere('s.createdAt > :since')
            ->setParameter('reporter', $reporter)
            ->setParameter('since', $since);
    }

    /** A player who has just linked Discord gets the reports they made there without an account. */
    public function takeOverGuestReports(User $user): void
    {
        $this->getEntityManager()->createQuery(
            'UPDATE '.BossSpawn::class.' s SET s.reportedBy = :user, s.guestDiscordUserId = NULL, s.guestDiscordName = NULL WHERE s.guestDiscordUserId = :discord',
        )->execute(['user' => $user, 'discord' => $user->getDiscordUserId()]);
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
