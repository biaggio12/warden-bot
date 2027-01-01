<?php

namespace App\Dto;

use Symfony\Component\Serializer\Attribute\SerializedName;
use Symfony\Component\Validator\Constraints as Assert;

/** Who reported a boss on Discord; they may have no account. */
final readonly class BossReporterRequest
{
    public function __construct(
        #[SerializedName('discord_user_id')]
        #[Assert\NotBlank]
        #[Assert\Regex('/^\d{5,32}$/', message: 'Invalid Discord user id.')]
        public ?string $discordUserId = null,

        #[SerializedName('discord_name')]
        #[Assert\NotBlank]
        #[Assert\Length(max: 64)]
        public ?string $discordName = null,
    ) {
    }
}
