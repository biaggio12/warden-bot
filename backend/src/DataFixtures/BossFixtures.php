<?php

namespace App\DataFixtures;

use App\Entity\Boss;
use App\Service\BossData;
use Doctrine\Bundle\FixturesBundle\Fixture;
use Doctrine\Persistence\ObjectManager;

/** Loading fixtures empties every table, so the bosses the migration added are put back here. */
final class BossFixtures extends Fixture
{
    public function load(ObjectManager $manager): void
    {
        foreach (BossData::load() as $entry) {
            $manager->persist(new Boss($entry['name'], $entry['spots'], $entry['image']));
        }
        $manager->flush();
    }
}
