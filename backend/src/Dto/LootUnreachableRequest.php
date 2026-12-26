<?php

namespace App\Dto;

use Symfony\Component\Validator\Constraints as Assert;

/** The players the bot could not send the private reminder to. */
final readonly class LootUnreachableRequest
{
    public function __construct(
        /** @var list<string> */
        #[Assert\Count(max: 50)]
        #[Assert\All([new Assert\Type('string'), new Assert\Regex('/^\d{5,32}$/', message: 'Invalid Discord user id.')])]
        public array $players = [],
    ) {
    }
}
