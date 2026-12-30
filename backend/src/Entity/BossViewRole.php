<?php

namespace App\Entity;

use App\Repository\BossViewRoleRepository;
use Doctrine\ORM\Mapping as ORM;

/** One of the Discord roles whose members see the bosses on the website, chosen by an admin (see BossAccess). */
#[ORM\Entity(repositoryClass: BossViewRoleRepository::class)]
#[ORM\Table(name: 'boss_view_roles')]
class BossViewRole
{
    public function __construct(
        #[ORM\Id]
        #[ORM\Column(length: 20)]
        private string $guildId,
        #[ORM\Id]
        #[ORM\Column(length: 20)]
        private string $roleId,
    ) {
    }

    public function getGuildId(): string
    {
        return $this->guildId;
    }

    public function getRoleId(): string
    {
        return $this->roleId;
    }

    /** @return array{guild_id: string, role_id: string} */
    public function toArray(): array
    {
        return ['guild_id' => $this->guildId, 'role_id' => $this->roleId];
    }
}
