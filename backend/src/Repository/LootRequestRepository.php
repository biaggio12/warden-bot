<?php

namespace App\Repository;

use App\Entity\BossSpawn;
use App\Entity\LootRequest;
use App\Entity\User;
use Doctrine\Bundle\DoctrineBundle\Repository\ServiceEntityRepository;
use Doctrine\DBAL\LockMode;
use Doctrine\Persistence\ManagerRegistry;

/**
 * @extends ServiceEntityRepository<LootRequest>
 */
class LootRequestRepository extends ServiceEntityRepository
{
    public function __construct(ManagerRegistry $registry)
    {
        parent::__construct($registry, LootRequest::class);
    }

    /** Fresh and locked, as several players answer at once and share one row. Needs a transaction. */
    public function findLocked(BossSpawn $spawn): ?LootRequest
    {
        return $this->find($spawn->getId(), LockMode::PESSIMISTIC_WRITE);
    }

    /** @return list<LootRequest> still open ones about other players' reports, newest first */
    public function findOpenOfOthers(?User $viewer, \DateTimeImmutable $now, int $limit): array
    {
        $qb = $this->createQueryBuilder('l')
            ->addSelect('s', 'b')
            ->join('l.spawn', 's')
            ->join('s.boss', 'b')
            ->where('l.expiresAt > :now')
            ->setParameter('now', $now)
            ->orderBy('l.askedAt', 'DESC')
            ->setMaxResults($limit);
        if (null !== $viewer) {
            $qb->andWhere('s.reportedBy <> :viewer OR s.reportedBy IS NULL')->setParameter('viewer', $viewer);
        }

        return $qb->getQuery()->getResult();
    }

    /** @return list<LootRequest> newest first */
    public function findAskedBetween(\DateTimeImmutable $from, \DateTimeImmutable $until): array
    {
        return $this->createQueryBuilder('l')
            ->addSelect('s', 'b')
            ->join('l.spawn', 's')
            ->join('s.boss', 'b')
            ->where('l.askedAt BETWEEN :from AND :until')
            ->setParameter('from', $from)
            ->setParameter('until', $until)
            ->orderBy('l.askedAt', 'DESC')
            ->getQuery()
            ->getResult();
    }

    /**
     * The requests about these reports: all of them, or only the reporter's own.
     *
     * @param list<string> $spawnIds
     *
     * @return array<string, LootRequest> by report id
     */
    public function findOfReports(array $spawnIds, ?User $reporter = null): array
    {
        if ([] === $spawnIds) {
            return [];
        }
        $qb = $this->createQueryBuilder('l')
            ->addSelect('s')
            ->join('l.spawn', 's')
            ->where('s.id IN (:ids)')
            ->setParameter('ids', $spawnIds);
        if (null !== $reporter) {
            $qb->andWhere('s.reportedBy = :reporter')->setParameter('reporter', $reporter);
        }

        $byReport = [];
        foreach ($qb->getQuery()->getResult() as $request) {
            $byReport[$request->getSpawn()->getId()->toRfc4122()] = $request;
        }

        return $byReport;
    }
}
