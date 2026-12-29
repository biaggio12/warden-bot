<?php

namespace App\Http;

use App\Entity\Boss;
use App\Entity\BossSpawn;
use App\Entity\Character;
use App\Entity\LootRequest;
use App\Entity\Monster;
use App\Entity\User;
use App\Entity\WardenSpawn;
use App\Messenger\JsonEventSerializer;

/**
 * Explicit response shapes for the public API contract.
 */
final class Json
{
    public static function date(\DateTimeImmutable $date): string
    {
        return JsonEventSerializer::formatDate($date);
    }

    /**
     * @return array<string, mixed>
     */
    public static function user(User $user): array
    {
        return [
            'id' => $user->getId(),
            'email' => $user->getEmail(),
            'display_name' => $user->getDisplayName(),
            'discord_linked' => null !== $user->getDiscordUserId(),
            'discord_username' => $user->getDiscordUsername(),
        ];
    }

    /**
     * @return array<string, mixed>
     */
    public static function monster(Monster $monster): array
    {
        return [
            'id' => $monster->getId(),
            'name' => $monster->getName(),
            'category' => $monster->getCategory(),
            'charm_points' => $monster->getCharmPoints(),
            'image_url' => $monster->getImageUrl(),
        ];
    }

    /**
     * @return array<string, mixed>
     */
    public static function character(Character $character): array
    {
        return [
            'id' => $character->getId()->toRfc4122(),
            'name' => $character->getName(),
            'server_name' => $character->getServerName(),
        ];
    }

    /**
     * @param array{characters: list<string>, discord_name: ?string} $reportedBy see ReporterInfo
     *
     * @return array<string, mixed>
     */
    public static function wardenSpawn(WardenSpawn $spawn, array $reportedBy, User $viewer): array
    {
        return [
            'id' => $spawn->getId()->toRfc4122(),
            'monster' => [
                'id' => $spawn->getMonster()->getId(),
                'name' => $spawn->getMonster()->getName(),
                'image_url' => $spawn->getMonster()->getImageUrl(),
            ],
            'server_name' => $spawn->getServerName(),
            'city' => $spawn->getCity(),
            'location_description' => $spawn->getLocationDescription(),
            'additional_info' => $spawn->getAdditionalInfo(),
            'reported_by' => $reportedBy,
            // Only the reporter may mark it as gone.
            'is_yours' => $spawn->isReportedBy($viewer),
            'status' => $spawn->getStatus()->value,
            'created_at' => self::date($spawn->getCreatedAt()),
            'expires_at' => self::date($spawn->getExpiresAt()),
        ];
    }

    /**
     * @return array{id: ?int, name: string, spots: list<string>, image_url: ?string}
     */
    public static function boss(Boss $boss): array
    {
        return ['id' => $boss->getId(), 'name' => $boss->getName(), 'spots' => $boss->getSpots(), 'image_url' => $boss->getImageUrl()];
    }

    /**
     * Who sent the loot screenshots asked for and who still has not; for the reporter and admins only.
     *
     * @return array<string, mixed>
     */
    public static function loot(LootRequest $request, \DateTimeImmutable $now): array
    {
        $players = [];
        foreach ($request->getPlayers() as $id => $p) {
            $players[] = [
                'discord_user_id' => (string) $id,
                'name' => $p['name'],
                'status' => $p['status'],
                'dm_failed' => $p['dm_failed'],
                'reminded' => $p['reminded'],
                'message_url' => null === $p['message_id'] ? null : \sprintf('https://discord.com/channels/%s/%s/%s', $request->getGuildId(), $p['channel_id'], $p['message_id']),
            ];
        }

        return [
            'guild_id' => $request->getGuildId(),
            'open' => $request->isOpen($now),
            'asked_at' => self::date($request->getAskedAt()),
            'expires_at' => self::date($request->getExpiresAt()),
            'players' => $players,
        ];
    }

    /**
     * @param array{characters: list<string>, discord_name: ?string} $reportedBy see ReporterInfo
     *
     * @return array<string, mixed>
     */
    public static function bossSpawn(BossSpawn $spawn, array $reportedBy): array
    {
        return [
            'id' => $spawn->getId()->toRfc4122(),
            'boss' => self::boss($spawn->getBoss()),
            'server_name' => $spawn->getServerName(),
            'location' => $spawn->getLocation(),
            'additional_info' => $spawn->getAdditionalInfo(),
            'reported_by' => $reportedBy,
            'status' => $spawn->getStatus()->value,
            'created_at' => self::date($spawn->getCreatedAt()),
            'expires_at' => self::date($spawn->getExpiresAt()),
        ];
    }
}
