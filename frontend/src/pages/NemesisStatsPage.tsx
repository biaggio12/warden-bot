import { useState } from 'react';
import { endpoints } from '../api/endpoints';
import type { StatsPeriod } from '../api/types';
import { PageHead } from '../components/PageHead';
import { useAsync } from '../lib/useAsync';
import { DailyChart, Leaderboard, PeriodPicker, StatTile, TopList, readPeriod, savePeriod } from './StatsPage';

/** The Nemesis side of the Stats tab. Boss reports earn no points, so there is no points ranking. */
export default function NemesisStatsPage() {
  const [period, setPeriod] = useState<StatsPeriod>(readPeriod);
  const stats = useAsync(() => endpoints.bossStats(period), [period]);
  const data = stats.data;

  return (
    <>
      <PageHead
        title="Nemesis stats"
        lead="Who reports the most Nemesis bosses, and which ones turn up."
        aside={
          <PeriodPicker
            value={period}
            onChange={(next) => {
              savePeriod(next);
              setPeriod(next);
            }}
          />
        }
      />

      {stats.error && !data && <p className="panel p-4 text-hp">{stats.error.message}</p>}

      {data && (
        <div className={`space-y-8 transition-opacity duration-(--dur-short) ${stats.loading ? 'opacity-60' : ''}`}>
          <dl className="panel grid grid-cols-2 lg:grid-cols-4">
            <StatTile label="Reports" value={data.totals.reports} />
            <StatTile label="Active now" value={data.totals.active_now} />
            <StatTile label="Killed" value={data.totals.killed} />
            <StatTile
              label="Your rank"
              value={data.you.rank ? `#${data.you.rank}` : 'None'}
              note={data.you.rank ? `of ${data.you.reporters}, ${data.you.reports} ${data.you.reports === 1 ? 'report' : 'reports'}` : 'no reports yet'}
            />
          </dl>

          <DailyChart days={data.reports_per_day} period={period} />

          <Leaderboard
            title="Top reporters"
            rows={data.leaderboard.map((row) => ({ ...row, value: row.reports }))}
            unit={['report', 'reports']}
            empty="No reports in this period yet."
          />

          <div className="grid gap-8 md:grid-cols-2">
            <TopList title="Most reported bosses" rows={data.top_bosses} />
            <TopList title="Top worlds" rows={data.top_worlds} />
          </div>
        </div>
      )}
    </>
  );
}
