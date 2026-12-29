<?php

namespace App\Dto;

use Symfony\Component\Serializer\Attribute\SerializedName;
use Symfony\Component\Validator\Constraints as Assert;

/** A player's screenshots, already posted by the bot in this message. */
final readonly class LootScreenshotRequest
{
    public function __construct(
        #[SerializedName('discord_user_id')]
        #[Assert\NotBlank]
        #[Assert\Regex('/^\d{5,32}$/', message: 'Invalid Discord user id.')]
        public ?string $discordUserId = null,

        #[SerializedName('channel_id')]
        #[Assert\NotBlank]
        #[Assert\Regex('/^\d{5,20}$/')]
        public ?string $channelId = null,

        #[SerializedName('message_id')]
        #[Assert\NotBlank]
        #[Assert\Regex('/^\d{5,20}$/')]
        public ?string $messageId = null,

        #[Assert\Length(max: 64)]
        public ?string $name = null,
    ) {
    }
}
