<?php

namespace App\Repository;

use App\Entity\BossRoleBan;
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

    /**
     * @param User|string $viewer the Discord user id of a player without an account
     *
     * @return list<LootRequest> still open ones about other players' reports, newest first
     */
    public function findOpenOfOthers(User|string $viewer, \DateTimeImmutable $now, int $limit): array
    {
        $reporter = $viewer instanceof User ? 's.reportedBy' : 's.guestDiscordUserId';

        return $this->createQueryBuilder('l')
            ->addSelect('s', 'b')
            ->join('l.spawn', 's')
            ->join('s.boss', 'b')
            ->where('l.expiresAt > :now')
            ->andWhere("$reporter <> :viewer OR $reporter IS NULL")
            ->setParameter('now', $now)
            ->setParameter('viewer', $viewer)
            ->orderBy('l.askedAt', 'DESC')
            ->setMaxResults($limit)
            ->getQuery()
            ->getResult();
    }

    /** @return list<LootRequest> open ones asked before `$askedBefore` whose automatic reminder is due */
    public function findToRemind(\DateTimeImmutable $askedBefore, \DateTimeImmutable $now): array
    {
        $requests = $this->createQueryBuilder('l')
            ->addSelect('s')
            ->join('l.spawn', 's')
            ->where('l.askedAt <= :before AND l.expiresAt > :now AND l.reminderQueuedAt IS NULL')
            ->setParameter('before', $askedBefore)
            ->setParameter('now', $now)
            ->getQuery()
            ->getResult();

        return array_values(array_filter($requests, static fn (LootRequest $r): bool => [] !== $r->toRemind()));
    }

    /** @return list<LootRequest> those that ended in between with someone's screenshot missing */
    public function findEndedIncomplete(\DateTimeImmutable $since, \DateTimeImmutable $until): array
    {
        $requests = $this->createQueryBuilder('l')
            ->addSelect('s', 'b')
            ->join('l.spawn', 's')
            ->join('s.boss', 'b')
            ->where('l.expiresAt > :since AND l.expiresAt <= :until')
            ->setParameter('since', $since)
            ->setParameter('until', $until)
            ->orderBy('l.expiresAt')
            ->getQuery()
            ->getResult();

        return array_values(array_filter($requests, static fn (LootRequest $r): bool => $r->isIncomplete()));
    }

    /** @return list<LootRequest> over, and still missing the banned player's screenshot; newest first */
    public function findOwed(BossRoleBan $ban, \DateTimeImmutable $now): array
    {
        $requests = $this->createQueryBuilder('l')
            ->addSelect('s', 'b')
            ->join('l.spawn', 's')
            ->join('s.boss', 'b')
            ->where('l.guildId = :guild AND s.serverName = :world AND l.expiresAt <= :now AND l.askedAt >= :since')
            ->setParameter('guild', $ban->getGuildId())
            ->setParameter('world', $ban->getServerName())
            ->setParameter('now', $now)
            ->setParameter('since', $ban->owesSince())
            ->orderBy('l.askedAt', 'DESC')
            ->getQuery()
            ->getResult();

        return array_values(array_filter($requests, static fn (LootRequest $r): bool => $r->isWaitingFor($ban->getDiscordUserId())));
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
