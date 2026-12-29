<?php

namespace App\Repository;

use App\Entity\WardenSpawn;
use App\Entity\WardenSpawnPresence;
use Doctrine\Bundle\DoctrineBundle\Repository\ServiceEntityRepository;
use Doctrine\DBAL\ArrayParameterType;
use Doctrine\Persistence\ManagerRegistry;

/**
 * @extends ServiceEntityRepository<WardenSpawnPresence>
 */
class WardenSpawnPresenceRepository extends ServiceEntityRepository
{
    public function __construct(ManagerRegistry $registry)
    {
        parent::__construct($registry, WardenSpawnPresence::class);
    }

    public function findOneByAlert(WardenSpawn $spawn, string $messageId): ?WardenSpawnPresence
    {
        return $this->findOneBy(['spawn' => $spawn, 'messageId' => $messageId]);
    }

    /**
     * Whether the reporter clicked [No Need] on any of the report's alerts (stored in
     * on_site): they hand [Dead] over to everyone.
     */
    public function reporterSaidNoNeed(WardenSpawn $spawn): bool
    {
        $discordUserId = $spawn->getReportedBy()?->getDiscordUserId();
        if (null === $discordUserId) {
            return false;
        }
        foreach ($this->findBy(['spawn' => $spawn]) as $presence) {
            if (\in_array($discordUserId, $presence->getOnSite(), true)) {
                return true;
            }
        }

        return false;
    }

    /**
     * How many different players clicked [OMW] on each report, over all of its alerts
     * (a player on the list of two alerts counts once). The reporter is not counted: they are
     * at the Warden already. Reports nobody is on the way to are left out.
     *
     * @param list<WardenSpawn> $spawns
     *
     * @return array<string, int> report id => players on the way
     */
    public function onMyWayCounts(array $spawns): array
    {
        if ([] === $spawns) {
            return [];
        }
        $rows = $this->getEntityManager()->getConnection()->fetchAllAssociative(
            'SELECT p.spawn_id, COUNT(DISTINCT omw.player) AS players
             FROM warden_spawn_presence p
             JOIN warden_spawns s ON s.id = p.spawn_id
             LEFT JOIN users u ON u.id = s.reported_by_user_id
             CROSS JOIN LATERAL json_array_elements_text(p.on_my_way) AS omw(player)
             WHERE p.spawn_id IN (:ids) AND omw.player IS DISTINCT FROM u.discord_user_id
             GROUP BY p.spawn_id',
            ['ids' => array_map(static fn (WardenSpawn $s): string => $s->getId()->toRfc4122(), $spawns)],
            ['ids' => ArrayParameterType::STRING],
        );

        $counts = [];
        foreach ($rows as $row) {
            $counts[(string) $row['spawn_id']] = (int) $row['players'];
        }

        return $counts;
    }
}
