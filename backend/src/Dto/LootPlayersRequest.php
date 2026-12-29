<?php

namespace App\Dto;

use Symfony\Component\Serializer\Attribute\SerializedName;
use Symfony\Component\Validator\Constraints as Assert;

/** The reporter corrects the list of players. */
final readonly class LootPlayersRequest
{
    public function __construct(
        #[SerializedName('discord_user_id')]
        #[Assert\NotBlank]
        #[Assert\Regex('/^\d{5,32}$/', message: 'Invalid Discord user id.')]
        public ?string $discordUserId = null,

        /** @var array<int|string, string> Discord user id => name */
        #[Assert\Count(max: 25)]
        #[Assert\All([new Assert\Type('string'), new Assert\Length(max: 64)])]
        public array $add = [],

        /** @var list<string> */
        #[Assert\Count(max: 25)]
        #[Assert\All([new Assert\Type('string'), new Assert\Regex('/^\d{5,32}$/', message: 'Invalid Discord user id.')])]
        public array $remove = [],
    ) {
    }
}
