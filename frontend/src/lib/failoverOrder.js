// The order the servers take the shared address in.
export const byFailover = (a, b) =>
  (b.ha_role === 'primary') - (a.ha_role === 'primary') || (b.failover_priority ?? 100) - (a.failover_priority ?? 100);
