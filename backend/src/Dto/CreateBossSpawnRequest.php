<?php

namespace App\Dto;

use App\Service\PlainTextSanitizer;
use App\Validator\ActiveWorld;
use Symfony\Component\Serializer\Attribute\SerializedName;
use Symfony\Component\Validator\Constraints as Assert;

final readonly class CreateBossSpawnRequest
{
    /** Optional, a boss has known spots. Sanitized before validation, so the limit applies to what gets stored. */
    #[SerializedName('location_description')]
    #[Assert\Length(max: 255)]
    public ?string $locationDescription;

    /** Optional free-form notes; line breaks are kept. */
    #[SerializedName('additional_info')]
    #[Assert\Length(max: 500)]
    public ?string $additionalInfo;

    public function __construct(
        #[SerializedName('boss_id')]
        #[Assert\NotNull]
        #[Assert\Positive]
        public ?int $bossId = null,

        #[SerializedName('server_name')]
        #[Assert\NotBlank]
        #[ActiveWorld]
        public ?string $serverName = null,

        ?string $locationDescription = null,

        ?string $additionalInfo = null,

        #[SerializedName('discord_guild_id')]
        #[Assert\Regex('/^\d{17,20}$/', message: 'Not a Discord server id.')]
        public ?string $discordGuildId = null,

        /** Set by the bot when the player reported by tagging the boss's role: the alert does not ping it again. */
        #[SerializedName('role_tagged')]
        public bool $roleTagged = false,
    ) {
        $location = null === $locationDescription ? '' : PlainTextSanitizer::sanitize($locationDescription);
        $this->locationDescription = '' === $location ? null : $location;
        $info = null === $additionalInfo ? '' : PlainTextSanitizer::sanitizeMultiline($additionalInfo);
        $this->additionalInfo = '' === $info ? null : $info;
    }
}
