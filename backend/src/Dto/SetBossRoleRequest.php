<?php

namespace App\Dto;

use Symfony\Component\Serializer\Attribute\SerializedName;
use Symfony\Component\Validator\Constraints as Assert;

/** Which role of a Discord server opens the boss channels of a world. */
final readonly class SetBossRoleRequest
{
    public function __construct(
        #[SerializedName('guild_id')]
        #[Assert\NotBlank]
        #[Assert\Regex('/^\d{17,20}$/', message: 'Not a Discord server id.')]
        public ?string $guildId = null,
        #[SerializedName('server_name')]
        #[Assert\NotBlank]
        public ?string $serverName = null,
        /** Null: none, so nobody loses a role on that world. */
        #[SerializedName('role_id')]
        #[Assert\Regex('/^\d{17,20}$/', message: 'Not a Discord role id.')]
        public ?string $roleId = null,
    ) {
    }
}
