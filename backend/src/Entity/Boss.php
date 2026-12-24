<?php

namespace App\Entity;

use App\Repository\BossRepository;
use Doctrine\DBAL\Types\Types;
use Doctrine\ORM\Mapping as ORM;

/** A boss of the Bosstiary's Nemesis class (data/nemesis.json); kept apart from the bestiary's monsters. */
#[ORM\Entity(repositoryClass: BossRepository::class)]
#[ORM\Table(name: 'bosses')]
class Boss
{
    #[ORM\Id]
    #[ORM\GeneratedValue]
    #[ORM\Column]
    private ?int $id = null;

    public function __construct(
        #[ORM\Column(length: 100, unique: true)]
        private string $name,
        /** @var list<string> the places it is known to appear at */
        #[ORM\Column(type: Types::JSON)]
        private array $spots = [],
        /** Animated GIF on TibiaWiki. */
        #[ORM\Column(length: 512, nullable: true)]
        private ?string $imageUrl = null,
    ) {
    }

    public function getId(): ?int
    {
        return $this->id;
    }

    public function getName(): string
    {
        return $this->name;
    }

    /** @return list<string> */
    public function getSpots(): array
    {
        return $this->spots;
    }

    public function getImageUrl(): ?string
    {
        return $this->imageUrl;
    }
}
