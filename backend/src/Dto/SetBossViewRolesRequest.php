<?php

namespace App\Dto;

use Symfony\Component\Serializer\Attribute\SerializedName;
use Symfony\Component\Validator\Constraints as Assert;

/** Every role of a Discord server whose members see the bosses on the website. */
final readonly class SetBossViewRolesRequest
{
    /** @param list<string> $roleIds */
    public function __construct(
        #[SerializedName('guild_id')]
        #[Assert\NotBlank]
        #[Assert\Regex('/^\d{17,20}$/', message: 'Not a Discord server id.')]
        public ?string $guildId = null,
        /** Empty: none on this server. */
        #[SerializedName('role_ids')]
        #[Assert\NotNull]
        #[Assert\Count(max: 50)]
        #[Assert\All([new Assert\Type('string'), new Assert\Regex('/^\d{17,20}$/', message: 'Not a Discord role id.')])]
        public ?array $roleIds = null,
    ) {
    }
}
