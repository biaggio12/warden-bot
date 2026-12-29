<?php

namespace App\Service;

/**
 * The time window of a Stats request: a preset period (StatsService::PERIODS) ending now,
 * or a custom range of whole UTC days picked by the player.
 */
final readonly class StatsWindow
{
    public const CUSTOM = 'custom';
    /** Longest window (in days) a custom period may span. */
    public const MAX_CUSTOM_DAYS = 366;
    /** Days shown in the daily chart for the "all" period. */
    private const ALL_TIME_CHART_DAYS = 90;

    private function __construct(
        public string $period,
        /** Reports made at or after this moment count. */
        public \DateTimeImmutable $since,
        /** ... and strictly before this one. */
        public \DateTimeImmutable $until,
        /** First and last day of the daily chart. */
        public \DateTimeImmutable $chartFrom,
        public \DateTimeImmutable $chartTo,
    ) {
    }

    /**
     * @param string|null $from first day of a custom period (YYYY-MM-DD, UTC, inclusive)
     * @param string|null $to   last day of a custom period (YYYY-MM-DD, UTC, inclusive)
     *
     * @throws \InvalidArgumentException with a message fit for the player
     */
    public static function resolve(string $period, ?string $from, ?string $to, \DateTimeImmutable $now): self
    {
        $today = $now->setTime(0, 0);
        // Just past now, so a report made this very second is in.
        $untilNow = $now->modify('+1 second');

        if (self::CUSTOM === $period) {
            $fromDay = self::parseDay($from);
            $toDay = self::parseDay($to);
            if (null === $fromDay || null === $toDay) {
                throw new \InvalidArgumentException('A custom period needs from and to as YYYY-MM-DD.');
            }
            if ($fromDay > $toDay) {
                throw new \InvalidArgumentException('from must not be after to.');
            }
            if ($fromDay->diff($toDay)->days + 1 > self::MAX_CUSTOM_DAYS) {
                throw new \InvalidArgumentException(\sprintf('A custom period can span at most %d days.', self::MAX_CUSTOM_DAYS));
            }
            $todayUtc = $now->setTimezone(new \DateTimeZone('UTC'))->setTime(0, 0);
            if ($fromDay > $todayUtc) {
                throw new \InvalidArgumentException('from must not be in the future.');
            }
            $endOfTo = $toDay->modify('+1 day');

            // A to past today is fine, but neither the window nor the chart runs past now.
            return new self($period, $fromDay, min($endOfTo, $untilNow), $fromDay, min($toDay, $todayUtc));
        }

        if (!\array_key_exists($period, StatsService::PERIODS)) {
            throw new \InvalidArgumentException('period must be one of: '.implode(', ', [...array_keys(StatsService::PERIODS), self::CUSTOM]).'.');
        }
        $days = StatsService::PERIODS[$period];
        $since = null === $days ? new \DateTimeImmutable('1970-01-01 00:00:00') : $today->modify(\sprintf('-%d days', $days - 1));

        return new self($period, $since, $untilNow, $today->modify(\sprintf('-%d days', ($days ?? self::ALL_TIME_CHART_DAYS) - 1)), $today);
    }

    public function isCustom(): bool
    {
        return self::CUSTOM === $this->period;
    }

    private static function parseDay(?string $value): ?\DateTimeImmutable
    {
        if (null === $value) {
            return null;
        }
        $date = \DateTimeImmutable::createFromFormat('!Y-m-d', $value, new \DateTimeZone('UTC'));

        return false !== $date && $date->format('Y-m-d') === $value ? $date : null;
    }
}
