<?php

namespace App\Repository;

use App\Entity\Monster;
use App\Entity\WardenSpawn;
use Doctrine\Bundle\DoctrineBundle\Repository\ServiceEntityRepository;
use Doctrine\Persistence\ManagerRegistry;

/**
 * @extends ServiceEntityRepository<Monster>
 */
class MonsterRepository extends ServiceEntityRepository
{
    public function __construct(ManagerRegistry $registry)
    {
        parent::__construct($registry, Monster::class);
    }

    /**
     * @return list<Monster>
     */
    public function findAllOrdered(): array
    {
        return $this->createQueryBuilder('m')
            ->orderBy('m.category')
            ->addOrderBy('m.name')
            ->getQuery()
            ->getResult();
    }

    /**
     * @param list<int> $ids
     *
     * @return list<int> the subset of $ids that exist
     */
    public function findExistingIds(array $ids): array
    {
        if ([] === $ids) {
            return [];
        }

        return array_map('intval', $this->createQueryBuilder('m')
            ->select('m.id')
            ->where('m.id IN (:ids)')
            ->setParameter('ids', $ids)
            ->getQuery()
            ->getSingleColumnResult());
    }

    /**
     * @return list<string> names of the monsters without a single report, all time
     */
    public function findNeverReportedNames(): array
    {
        return $this->createQueryBuilder('m')
            ->select('m.name')
            ->where('NOT EXISTS (SELECT s.id FROM '.WardenSpawn::class.' s WHERE s.monster = m)')
            ->orderBy('m.name')
            ->getQuery()
            ->getSingleColumnResult();
    }
}
