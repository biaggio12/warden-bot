<?php

namespace App\Entity;

use App\Repository\BossRoleRepository;
use Doctrine\ORM\Mapping as ORM;

/** The Discord role that opens the boss channels of one world on one server, chosen by an admin. */
#[ORM\Entity(repositoryClass: BossRoleRepository::class)]
#[ORM\Table(name: 'boss_roles')]
class BossRole
{
    public function __construct(
        #[ORM\Id]
        #[ORM\Column(length: 20)]
        private string $guildId,
        #[ORM\Id]
        #[ORM\Column(length: 64)]
        private string $serverName,
        #[ORM\Column(length: 20)]
        private string $roleId,
    ) {
    }

    public function getServerName(): string
    {
        return $this->serverName;
    }

    public function getRoleId(): string
    {
        return $this->roleId;
    }

    public function changeRole(string $roleId): void
    {
        $this->roleId = $roleId;
    }

    /** @return array{guild_id: string, server_name: string, role_id: string} */
    public function toArray(): array
    {
        return ['guild_id' => $this->guildId, 'server_name' => $this->serverName, 'role_id' => $this->roleId];
    }
}
