<?php

namespace App\Dto;

use Symfony\Component\Serializer\Attribute\SerializedName;
use Symfony\Component\Validator\Constraints as Assert;

/** Who clicked, and (to ask for loot) on which Discord server. */
final readonly class LootActorRequest
{
    public function __construct(
        #[SerializedName('discord_user_id')]
        #[Assert\NotBlank]
        #[Assert\Regex('/^\d{5,32}$/', message: 'Invalid Discord user id.')]
        public ?string $discordUserId = null,

        #[SerializedName('guild_id')]
        #[Assert\Regex('/^\d{17,20}$/', message: 'Not a Discord server id.')]
        public ?string $guildId = null,
    ) {
    }
}
