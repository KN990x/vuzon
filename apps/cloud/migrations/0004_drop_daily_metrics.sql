-- vuzon: drop the daily counters. Contract step: nothing has read or written them since the Worker
-- stopped recording its own metrics. They held totals only, no personal data.
DROP TABLE daily_metrics;
