<?php

namespace App\Repository;

use App\Entity\BossSpawn;
use App\Entity\BossSpawnPresence;
use Doctrine\Bundle\DoctrineBundle\Repository\ServiceEntityRepository;
use Doctrine\Persistence\ManagerRegistry;

/**
 * @extends ServiceEntityRepository<BossSpawnPresence>
 */
class BossSpawnPresenceRepository extends ServiceEntityRepository
{
    public function __construct(ManagerRegistry $registry)
    {
        parent::__construct($registry, BossSpawnPresence::class);
    }

    public function findOneByAlert(BossSpawn $spawn, string $messageId): ?BossSpawnPresence
    {
        return $this->findOneBy(['spawn' => $spawn, 'messageId' => $messageId]);
    }
}
