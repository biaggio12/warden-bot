<?php

namespace App\Repository;

use App\Entity\Character;
use App\Entity\CharacterKilledMonster;
use App\Entity\Monster;
use Doctrine\Bundle\DoctrineBundle\Repository\ServiceEntityRepository;
use Doctrine\DBAL\ArrayParameterType;
use Doctrine\DBAL\ParameterType;
use Doctrine\Persistence\ManagerRegistry;

/**
 * @extends ServiceEntityRepository<CharacterKilledMonster>
 */
class CharacterKilledMonsterRepository extends ServiceEntityRepository
{
    public function __construct(ManagerRegistry $registry)
    {
        parent::__construct($registry, CharacterKilledMonster::class);
    }

    public function findOneFor(Character $character, Monster $monster): ?CharacterKilledMonster
    {
        return $this->findOneBy(['character' => $character, 'monster' => $monster]);
    }

    /**
     * Records a kill unless it already exists. Uses ON CONFLICT so concurrent
     * duplicate requests never hit a unique constraint violation.
     *
     * @return bool true when a new row was inserted
     */
    public function markKilled(Character $character, Monster $monster, \DateTimeImmutable $killedAt): bool
    {
        return 1 === $this->getEntityManager()->getConnection()->executeStatement(
            'INSERT INTO character_killed_monsters (character_id, monster_id, killed_at)
             VALUES (:character, :monster, :killed_at)
             ON CONFLICT (character_id, monster_id) DO NOTHING',
            [
                'character' => $character->getId()->toRfc4122(),
                'monster' => $monster->getId(),
                'killed_at' => $killedAt->format('Y-m-d H:i:s'),
            ],
        );
    }

    /**
     * @param list<int> $addIds
     * @param list<int> $removeIds
     */
    public function applyBulkChange(Character $character, array $addIds, array $removeIds, \DateTimeImmutable $killedAt): void
    {
        $connection = $this->getEntityManager()->getConnection();
        $characterId = $character->getId()->toRfc4122();

        $connection->transactional(static function ($connection) use ($characterId, $addIds, $removeIds, $killedAt): void {
            if ([] !== $removeIds) {
                $connection->executeStatement(
                    'DELETE FROM character_killed_monsters WHERE character_id = :character AND monster_id IN (:ids)',
                    ['character' => $characterId, 'ids' => $removeIds],
                    ['ids' => ArrayParameterType::INTEGER],
                );
            }

            if ([] !== $addIds) {
                $connection->executeStatement(
                    'INSERT INTO character_killed_monsters (character_id, monster_id, killed_at)
                     SELECT :character, m.id, :killed_at FROM monsters m WHERE m.id IN (:ids)
                     ON CONFLICT (character_id, monster_id) DO NOTHING',
                    ['character' => $characterId, 'ids' => $addIds, 'killed_at' => $killedAt->format('Y-m-d H:i:s')],
                    ['ids' => ArrayParameterType::INTEGER],
                );
            }
        });
    }

    /**
     * @return list<int>
     */
    public function findKilledMonsterIds(Character $character): array
    {
        return array_map('intval', $this->getEntityManager()->getConnection()->fetchFirstColumn(
            'SELECT monster_id FROM character_killed_monsters WHERE character_id = :character ORDER BY monster_id',
            ['character' => $character->getId()->toRfc4122()],
        ));
    }

    /**
     * Characters with the most monsters marked, all time. Ties share a rank; characters
     * with nothing marked are left out.
     *
     * @return list<array{rank: int, character: string, server_name: string, user_id: int, killed: int}>
     */
    public function characterRanking(int $limit): array
    {
        $rows = $this->getEntityManager()->getConnection()->fetchAllAssociative(
            'SELECT c.name, c.server_name, c.user_id, COUNT(*) AS killed,
                    RANK() OVER (ORDER BY COUNT(*) DESC) AS rank
             FROM character_killed_monsters k JOIN characters c ON c.id = k.character_id
             GROUP BY c.id, c.name, c.server_name, c.user_id
             ORDER BY killed DESC, c.name ASC
             LIMIT :limit',
            ['limit' => $limit],
            ['limit' => ParameterType::INTEGER],
        );

        return array_map(static fn (array $r): array => [
            'rank' => (int) $r['rank'],
            'character' => (string) $r['name'],
            'server_name' => (string) $r['server_name'],
            'user_id' => (int) $r['user_id'],
            'killed' => (int) $r['killed'],
        ], $rows);
    }
}
