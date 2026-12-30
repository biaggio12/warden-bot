<?php

namespace App\Repository;

use App\Entity\BossViewRole;
use Doctrine\Bundle\DoctrineBundle\Repository\ServiceEntityRepository;
use Doctrine\Persistence\ManagerRegistry;

/**
 * @extends ServiceEntityRepository<BossViewRole>
 */
class BossViewRoleRepository extends ServiceEntityRepository
{
    public function __construct(ManagerRegistry $registry)
    {
        parent::__construct($registry, BossViewRole::class);
    }

    /** @return array<string, list<string>> role ids by server */
    public function byGuild(): array
    {
        $roles = [];
        foreach ($this->findAll() as $role) {
            $roles[$role->getGuildId()][] = $role->getRoleId();
        }

        return $roles;
    }
}
