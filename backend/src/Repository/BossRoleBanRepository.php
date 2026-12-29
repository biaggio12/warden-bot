<?php

namespace App\Repository;

use App\Entity\BossRoleBan;
use Doctrine\Bundle\DoctrineBundle\Repository\ServiceEntityRepository;
use Doctrine\DBAL\LockMode;
use Doctrine\Persistence\ManagerRegistry;

/**
 * @extends ServiceEntityRepository<BossRoleBan>
 */
class BossRoleBanRepository extends ServiceEntityRepository
{
    public function __construct(ManagerRegistry $registry)
    {
        parent::__construct($registry, BossRoleBan::class);
    }

    public function of(string $guildId, string $serverName, string $discordUserId, ?LockMode $lock = null): ?BossRoleBan
    {
        return $this->find(['guildId' => $guildId, 'serverName' => $serverName, 'discordUserId' => $discordUserId], $lock);
    }
}
