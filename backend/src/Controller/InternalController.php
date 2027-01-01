<?php

namespace App\Controller;

use App\Dto\LinkDiscordRequest;
use App\Dto\UpdatePresenceRequest;
use App\Entity\WardenSpawnPresence;
use App\Entity\AlertChannel;
use App\Entity\BossSpawnPresence;
use App\Enum\AlertKind;
use App\Http\Problem;
use App\Repository\AlertChannelRepository;
use App\Repository\BossSpawnPresenceRepository;
use App\Repository\BossSpawnRepository;
use App\Repository\CharacterRepository;
use App\Repository\UserRepository;
use App\Repository\WardenSpawnPresenceRepository;
use App\Repository\WardenSpawnRepository;
use App\Service\PlayerNames;
use App\Service\SpawnHistory;
use Doctrine\ORM\EntityManagerInterface;
use Psr\Clock\ClockInterface;
use Symfony\Bundle\FrameworkBundle\Controller\AbstractController;
use Symfony\Component\HttpFoundation\JsonResponse;
use Symfony\Component\HttpKernel\Attribute\MapQueryParameter;
use Symfony\Component\HttpKernel\Attribute\MapRequestPayload;
use Symfony\Component\Routing\Attribute\Route;

/**
 * Endpoints for the Discord bot only (ROLE_BOT, see security.yaml).
 */
#[Route('/api/v1/internal')]
final class InternalController extends AbstractController
{
    /** A month and a bit, for the monthly summary across a summer-time change. */
    private const SUMMARY_MAX_DAYS = 32;

    /** The channels admins chose per server and world (the rest go by channel name). */
    #[Route('/alert-channels', name: 'api_internal_alert_channels', methods: ['GET'])]
    public function alertChannels(AlertChannelRepository $assignments): JsonResponse
    {
        $of = static fn (AlertKind $kind): array => array_map(static fn (AlertChannel $a): array => $a->toArray(), $assignments->all($kind));

        // Separate lists: a bot from before the bosses keeps reading only the Wardens' channels.
        return $this->json(['alert_channels' => $of(AlertKind::Warden), 'boss_channels' => $of(AlertKind::Boss), 'loot_channels' => $of(AlertKind::Loot)]);
    }

    /**
     * What happened per world between `since` and `until`, for the bot's daily, weekly and
     * monthly posts; `until` defaults to now, `since` to 24 hours before it.
     */
    #[Route('/daily-summary', name: 'api_internal_daily_summary', methods: ['GET'])]
    public function dailySummary(
        SpawnHistory $history,
        ClockInterface $clock,
        #[MapQueryParameter] ?string $until = null,
        #[MapQueryParameter] ?string $since = null,
    ): JsonResponse {
        try {
            $end = null === $until ? $clock->now() : new \DateTimeImmutable($until);
            $start = null === $since ? $end->modify('-24 hours') : new \DateTimeImmutable($since);
        } catch (\Exception) {
            return Problem::response(400, 'since and until must be dates and times.');
        }
        if ($start >= $end || $start < $end->modify('-'.self::SUMMARY_MAX_DAYS.' days')) {
            return Problem::response(400, 'since must be before until, at most '.self::SUMMARY_MAX_DAYS.' days.');
        }
        $utc = new \DateTimeZone('UTC');

        return $this->json([
            'since' => $start->setTimezone($utc)->format(\DATE_ATOM),
            'until' => $end->setTimezone($utc)->format(\DATE_ATOM),
            'worlds' => $history->summary($start, $end),
        ]);
    }

    /**
     * Who should get a DM about this spawn: linked players with a character on the
     * spawn's world that has not killed the monster yet.
     */
    #[Route('/warden-spawns/{spawn_id}/recipients', name: 'api_internal_spawn_recipients', methods: ['GET'])]
    public function recipients(string $spawn_id, WardenSpawnRepository $spawns, CharacterRepository $characters): JsonResponse
    {
        $spawn = $spawns->findByIdString($spawn_id) ?? throw $this->createNotFoundException('Report not found.');

        $byDiscordUser = [];
        foreach ($characters->findNotificationRecipients($spawn->getServerName(), (int) $spawn->getMonster()->getId()) as $row) {
            $byDiscordUser[$row['discord_user_id']]['discord_user_id'] = $row['discord_user_id'];
            $byDiscordUser[$row['discord_user_id']]['characters'][] = [
                'id' => $row['character_id'],
                'name' => $row['character_name'],
            ];
        }

        return $this->json([
            'spawn_id' => $spawn->getId()->toRfc4122(),
            'recipients' => array_values($byDiscordUser),
        ]);
    }

    /**
     * The full [OMW] / [No Need] lists of one alert (the alert itself names only the first
     * few). Empty lists for an alert nobody has clicked yet.
     */
    #[Route('/warden-spawns/{spawn_id}/presence/{message_id}', name: 'api_internal_presence_get', methods: ['GET'], requirements: ['message_id' => '\d{5,20}'])]
    public function presence(string $spawn_id, string $message_id, WardenSpawnRepository $spawns, WardenSpawnPresenceRepository $presences): JsonResponse
    {
        $spawn = $spawns->findByIdString($spawn_id) ?? throw $this->createNotFoundException('Report not found.');
        $presence = $presences->findOneByAlert($spawn, $message_id);

        return $this->json(['on_my_way' => $presence?->getOnMyWay() ?? [], 'on_site' => $presence?->getOnSite() ?? []]);
    }

    /** Replaces the lists of one alert; the bot sends them after every change. */
    #[Route('/warden-spawns/{spawn_id}/presence/{message_id}', name: 'api_internal_presence_put', methods: ['PUT'], requirements: ['message_id' => '\d{5,20}'])]
    public function updatePresence(
        string $spawn_id,
        string $message_id,
        #[MapRequestPayload] UpdatePresenceRequest $payload,
        WardenSpawnRepository $spawns,
        WardenSpawnPresenceRepository $presences,
        EntityManagerInterface $em,
        ClockInterface $clock,
    ): JsonResponse {
        $spawn = $spawns->findByIdString($spawn_id) ?? throw $this->createNotFoundException('Report not found.');
        $presence = $presences->findOneByAlert($spawn, $message_id);
        if (null === $presence) {
            $presence = new WardenSpawnPresence($spawn, $message_id, $clock->now());
            $em->persist($presence);
        }
        $presence->replace($payload->onMyWay, $payload->onSite, $clock->now());
        $em->flush();

        return $this->json(['on_my_way' => $presence->getOnMyWay(), 'on_site' => $presence->getOnSite()]);
    }

    /** The full [OMW] / [On site] lists of one boss alert, like those of the Wardens above. */
    #[Route('/boss-spawns/{spawn_id}/presence/{message_id}', name: 'api_internal_boss_presence_get', methods: ['GET'], requirements: ['message_id' => '\d{5,20}'])]
    public function bossPresence(string $spawn_id, string $message_id, BossSpawnRepository $spawns, BossSpawnPresenceRepository $presences): JsonResponse
    {
        $spawn = $spawns->findByIdString($spawn_id) ?? throw $this->createNotFoundException('Report not found.');
        $presence = $presences->findOneByAlert($spawn, $message_id);

        return $this->json(['on_my_way' => $presence?->getOnMyWay() ?? [], 'on_site' => $presence?->getOnSite() ?? []]);
    }

    #[Route('/boss-spawns/{spawn_id}/presence/{message_id}', name: 'api_internal_boss_presence_put', methods: ['PUT'], requirements: ['message_id' => '\d{5,20}'])]
    public function updateBossPresence(
        string $spawn_id,
        string $message_id,
        #[MapRequestPayload] UpdatePresenceRequest $payload,
        BossSpawnRepository $spawns,
        BossSpawnPresenceRepository $presences,
        EntityManagerInterface $em,
        ClockInterface $clock,
    ): JsonResponse {
        $spawn = $spawns->findByIdString($spawn_id) ?? throw $this->createNotFoundException('Report not found.');
        $presence = $presences->findOneByAlert($spawn, $message_id);
        if (null === $presence) {
            $presence = new BossSpawnPresence($spawn, $message_id, $clock->now());
            $em->persist($presence);
        }
        $presence->replace($payload->onMyWay, $payload->onSite, $payload->names, $clock->now());
        $em->flush();

        return $this->json(['on_my_way' => $presence->getOnMyWay(), 'on_site' => $presence->getOnSite()]);
    }

    /** What the alerts call the players: `discord_user_ids` separated by commas; those without an account are left out. */
    #[Route('/player-names', name: 'api_internal_player_names', methods: ['GET'])]
    public function playerNames(PlayerNames $names, #[MapQueryParameter('discord_user_ids')] string $discordUserIds): JsonResponse
    {
        if (1 !== preg_match('/^\d{5,32}(,\d{5,32}){0,99}$/', $discordUserIds)) {
            return Problem::response(400, 'discord_user_ids must be 1 to 100 Discord user ids separated by commas.');
        }

        return $this->json(['players' => $names->ofDiscordUsers(explode(',', $discordUserIds))]);
    }

    #[Route('/discord-links', name: 'api_internal_discord_link', methods: ['POST'])]
    public function linkDiscord(
        #[MapRequestPayload] LinkDiscordRequest $payload,
        UserRepository $users,
        EntityManagerInterface $em,
        ClockInterface $clock,
        BossSpawnRepository $bossSpawns,
    ): JsonResponse {
        $user = $users->findOneByDiscordLinkCode((string) $payload->code);
        if (null === $user || !$user->isDiscordLinkCodeValid($clock->now())) {
            return Problem::response(404, 'The code is invalid or has expired. Generate a new one in the web app.');
        }

        $previous = $users->findOneByDiscordUserId((string) $payload->discordUserId);
        if (null !== $previous && $previous !== $user) {
            return Problem::response(409, 'This Discord account is already linked to another account.');
        }

        $user->linkDiscord((string) $payload->discordUserId);
        $em->flush();
        $bossSpawns->takeOverGuestReports($user);

        return $this->json(['display_name' => $user->getDisplayName(), 'discord_user_id' => $user->getDiscordUserId()]);
    }
}
