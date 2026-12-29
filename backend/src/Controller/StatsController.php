<?php

namespace App\Controller;

use App\Entity\User;
use App\Http\Problem;
use App\Service\StatsService;
use App\Service\StatsWindow;
use Psr\Clock\ClockInterface;
use Symfony\Bundle\FrameworkBundle\Controller\AbstractController;
use Symfony\Component\HttpFoundation\JsonResponse;
use Symfony\Component\HttpKernel\Attribute\MapQueryParameter;
use Symfony\Component\Routing\Attribute\Route;
use Symfony\Component\Security\Http\Attribute\CurrentUser;

final class StatsController extends AbstractController
{
    /**
     * period=7d|30d|all, or period=custom with from/to (YYYY-MM-DD, UTC, both inclusive).
     */
    #[Route('/api/v1/stats', name: 'api_stats', methods: ['GET'])]
    public function stats(
        #[CurrentUser] User $user,
        StatsService $stats,
        ClockInterface $clock,
        #[MapQueryParameter] string $period = '30d',
        #[MapQueryParameter] ?string $from = null,
        #[MapQueryParameter] ?string $to = null,
    ): JsonResponse {
        try {
            $window = StatsWindow::resolve($period, $from, $to, $clock->now());
        } catch (\InvalidArgumentException $e) {
            return Problem::response(400, $e->getMessage());
        }

        return $this->json($stats->build($window, $user));
    }
}
