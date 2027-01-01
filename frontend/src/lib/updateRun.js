import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import api from './api';

// Reported by install.sh, in this order.
const STEPS = {
  download: 'Downloading the new version',
  prepare:  'Preparing the server',
  backup:   'Making a restore point',
  build:    'Building the new version (usually the longest step)',
  database: 'Updating the database',
  restart:  'Restarting services',
  check:    'Checking that everything started',
  finish:   'Finishing up',
};
const STEP_KEYS = Object.keys(STEPS);

const QUIET_SECONDS = 180;       // no report for this long needs explaining
const LATE_START_SECONDS = 180;  // servers check for work once a minute
const LOST_SECONDS = 300;        // the restart itself takes a minute or two

// The state of the current update on every server. ClassGuard's own API goes
// away for a while during an update, so failed requests are expected: the last
// answer stays on screen and polling simply continues until it's back.
export function useUpdateRun() {
  const query = useQuery({
    queryKey: ['ha-update-progress'],
    queryFn:  () => api.get('/ha/update-progress', { signal: AbortSignal.timeout(8000) }),
    refetchInterval: q => (q.state.data?.nodes.some(n => n.running) ? 3000 : 30_000),
    refetchIntervalInBackground: true,
    networkMode: 'always',
    retry: false,
    staleTime: 0,
  });
  const nodes = query.data?.nodes || [];
  const running = nodes.some(n => n.running);

  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [running]);
  const age = Math.max(0, Math.round((now - query.dataUpdatedAt) / 1000));

  return {
    nodes: nodes.map(n => describe(n, running ? age : 0)),
    running,
    // Seconds without an answer, or null while the API responds.
    unreachableFor: running && query.isError ? age : null,
  };
}

// age: seconds since the API last answered, to keep the clock running.
function describe(node, age) {
  const { status, running, step } = node;
  if (status === 'completed') return { ...node, percent: 100, text: `Updated to ${node.target_version}` };
  if (status === 'failed') {
    return { ...node, percent: 100, text: node.cancelled ? 'Cancelled' : 'Update failed' };
  }

  const elapsed = node.elapsed_seconds + age;
  if (status === 'pending') {
    if (!running) return { ...node, percent: 0, text: `Scheduled for ${new Date(node.scheduled_at).toLocaleString()}` };
    if (node.waiting_for) return { ...node, percent: 0, elapsed: 0, text: `Waiting for ${node.waiting_for} to finish` };
    return {
      ...node,
      percent: 0,
      elapsed,
      text: 'Waiting to start',
      quiet: node.elapsed_seconds > LATE_START_SECONDS && "Hasn't started yet. Check that this server is on and can reach the primary server.",
    };
  }

  const index = STEP_KEYS.indexOf(step);
  // A server that was on 0.30 or older when it started doesn't report steps.
  const silent = node.last_report_seconds === null;
  return {
    ...node,
    elapsed,
    percent: index < 0 ? null : Math.round(((index + 0.5) / STEP_KEYS.length) * 100),
    text: index < 0 ? 'Updating' : `Step ${index + 1} of ${STEP_KEYS.length}: ${STEPS[step]}`,
    quiet: !silent && node.last_report_seconds > QUIET_SECONDS
      && `No news from this server for ${duration(node.last_report_seconds)}. If the update was interrupted, the server tries again by itself.`,
  };
}

export function connectionNote(unreachableFor) {
  if (unreachableFor === null) return null;
  return unreachableFor < LOST_SECONDS
    ? 'ClassGuard is restarting. This is normal, and the page reconnects by itself.'
    : `ClassGuard hasn't answered for ${duration(unreachableFor)}, which is longer than usual. Still trying. If it doesn't come back, check the server itself.`;
}

export function duration(seconds) {
  const m = Math.floor(seconds / 60);
  if (m >= 60) return `${Math.floor(m / 60)} h ${m % 60} min`;
  return m ? `${m} min ${seconds % 60} s` : `${seconds} s`;
}
