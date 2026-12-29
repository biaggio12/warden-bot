<?php

namespace App\Dto;

use Symfony\Component\Serializer\Attribute\SerializedName;
use Symfony\Component\Validator\Constraints as Assert;

/** Why a player has no screenshot to add. */
final readonly class LootDeclineRequest
{
    public function __construct(
        #[SerializedName('discord_user_id')]
        #[Assert\NotBlank]
        #[Assert\Regex('/^\d{5,32}$/', message: 'Invalid Discord user id.')]
        public ?string $discordUserId = null,

        #[Assert\NotNull]
        #[Assert\Choice(choices: ['NO_LOOT', 'ABSENT'])]
        public ?string $answer = null,
    ) {
    }
}
