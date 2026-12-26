<?php

namespace App\Repository;

use App\Entity\BossRole;
use Doctrine\Bundle\DoctrineBundle\Repository\ServiceEntityRepository;
use Doctrine\Persistence\ManagerRegistry;

/**
 * @extends ServiceEntityRepository<BossRole>
 */
class BossRoleRepository extends ServiceEntityRepository
{
    public function __construct(ManagerRegistry $registry)
    {
        parent::__construct($registry, BossRole::class);
    }

    public function of(string $guildId, string $serverName): ?BossRole
    {
        return $this->find(['guildId' => $guildId, 'serverName' => $serverName]);
    }
}
