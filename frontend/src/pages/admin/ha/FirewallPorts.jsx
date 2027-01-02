import { useQuery } from '@tanstack/react-query';
import api from '../../../lib/api';
import { SectionHeader } from '../../../components/page/PageHeader';
import Status from '../../../components/page/Status';

const hostOf = url => url?.replace(/^https?:\/\//, '');

function Ports({ title, text, rows }) {
  const withNeed = rows.some(r => r.needed !== undefined);
  return (
    <div>
      <h3 className="font-semibold text-slate-900">{title}</h3>
      <p className="text-sm text-slate-600 mt-0.5 mb-3 max-w-3xl">{text}</p>
      <div className="table-card table-stack">
        <table>
          <thead><tr><th>Port</th><th>Used For</th>{withNeed && <th>Open It?</th>}<th>Notes</th></tr></thead>
          <tbody>
            {rows.map(r => (
              <tr key={r.port}>
                <td className="font-medium text-slate-900 whitespace-nowrap">{r.port}</td>
                <td data-label="Used For" className="min-w-48">{r.use}</td>
                {withNeed && <td data-label="Open It?"><Status kind={r.needed ? 'good' : 'off'}>{r.needed ? 'Yes' : r.optional ? 'Optional' : 'No'}</Status></td>}
                <td data-label="Notes" className="min-w-56">{r.note}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// What ClassGuard itself needs. It can't see what the school's own firewall does.
export default function FirewallPorts() {
  const { data: vrrp } = useQuery({ queryKey: ['ha-vrrp'], queryFn: () => api.get('/ha/vrrp') });
  const { data: nodes = [] } = useQuery({ queryKey: ['ha-nodes'], queryFn: () => api.get('/ha/nodes') });
  const { data: vpn } = useQuery({ queryKey: ['vpn-config'], queryFn: () => api.get('/vpn/config').catch(() => ({})) });
  const { data: tls } = useQuery({ queryKey: ['tls-config'], queryFn: () => api.get('/tls') });

  const http01 = tls?.provider === 'http01';
  const names = new Intl.ListFormat('en').format(nodes.map(n => (n.api_url ? `${n.hostname} (${hostOf(n.api_url)})` : n.hostname)));
  const target = vrrp?.vip_address ? <>the shared address, <b>{vrrp.vip_address}</b></> : 'the shared address, once you have set one up';

  return (
    <div className="flex flex-col gap-6">
      <SectionHeader title="Firewall Ports">What to open on your own firewall, and what to leave closed.</SectionHeader>
      <Ports title="Between the Servers"
        text={<>{nodes.length > 1 ? <>{names} must reach each other</> : 'Your servers must reach each other'} on these, in the same network segment. None of this leaves your network.</>}
        rows={[
          { port: 'Protocol 112 (VRRP)', use: 'Agreeing on who holds the shared address', note: 'Multicast 224.0.0.18. No switch between the servers may filter it.' },
          { port: 'TCP 5432', use: 'Copying the database', note: 'ClassGuard only lets the other servers in.' },
          { port: 'TCP 8001', use: "DHCP servers copying each other's leases", note: 'Encrypted, and only the two servers can use it.' },
          { port: 'TCP 80', use: 'Updates, logs and health checks between servers', note: 'Inside your network only.' },
        ]} />
      <Ports title="From the Internet"
        text={<>Forward these to {target}, not to one server. Then they keep working when another server takes over.</>}
        rows={[
          { port: 'UDP 500 and 4500', use: 'VPN', needed: !!vpn?.enabled, note: vpn?.enabled ? 'The VPN is turned on.' : 'The VPN is turned off.' },
          { port: 'TCP 80 and 443', use: 'ClassGuard and the Chrome extension outside school', needed: http01, optional: true,
            note: http01
              ? "Let's Encrypt needs them to renew the TLS certificate. With a DNS provider, it doesn't."
              : 'Only if devices need policies outside school without the VPN, or you manage ClassGuard from outside.' },
        ]} />
      <div className="bg-amber-50 border border-amber-300 rounded-xl p-4 text-sm text-amber-900">
        <p className="font-semibold mb-1">Never open these to the internet</p>
        <p>SSH (22), PostgreSQL (5432), DNS (53) and DHCP (67). If you need SSH from outside, use the VPN.</p>
      </div>
    </div>
  );
}
