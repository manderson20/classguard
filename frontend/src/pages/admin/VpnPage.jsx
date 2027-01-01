import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import api from '../../lib/api';
import { ask, tell } from '../../lib/ask';
import ListEditor from '../../components/ListEditor';
import Modal from '../../components/Modal';
import Choice from '../../components/page/Choice';
import PageActions from '../../components/page/PageActions';
import PageHeader, { SectionHeader } from '../../components/page/PageHeader';
import RowMenu from '../../components/page/RowMenu';
import Status from '../../components/page/Status';
import Tabs from '../../components/page/Tabs';

const INPUT  = 'input';
const SELECT = 'input bg-white';
const MONO   = 'font-mono text-xs';

function Field({ label, hint, children }) {
  return (
    <label className="flex flex-col gap-1 text-xs font-medium text-slate-600">
      <span>{label}{hint && <span className="font-normal text-slate-500 ml-1">— {hint}</span>}</span>
      {children}
    </label>
  );
}

function CopyField({ label, value }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex items-center justify-between gap-3 py-2 border-b border-slate-100 last:border-b-0">
      <div className="min-w-0">
        <div className="text-xs text-slate-500">{label}</div>
        <div className={`${MONO} text-slate-800 truncate`}>{value || '—'}</div>
      </div>
      <button
        className="btn-secondary flex-shrink-0"
        onClick={() => { navigator.clipboard.writeText(value || ''); setCopied(true); setTimeout(() => setCopied(false), 1200); }}
        disabled={!value}
      >
        {copied ? 'Copied' : 'Copy'}
      </button>
    </div>
  );
}

function downloadText(filename, content) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([content], { type: 'text/plain' }));
  a.download = filename;
  a.click();
}

// macOS/iOS via Mosyle — the only platform actually in use here, so this is
// the one with a real walkthrough rather than just a values reference.
// ClassGuard can't push either profile itself (confirmed against Mosyle's
// actual API spec — no profile/payload endpoint exists at all), so this
// does as much of the work as possible short of that: every value an admin
// needs, in the order they're needed.
function MosylePanel({ cfg }) {
  const { data: vrrp } = useQuery({ queryKey: ['ha-vrrp'], queryFn: () => api.get('/ha/vrrp') });
  const server = vrrp?.vip_address || '(configure a VRRP VIP on the High Availability page first)';
  const scepUrl = `${window.location.origin}/scep/`;

  return (
    <div>
      <h4 className="font-semibold text-slate-800 text-sm mb-2">1. Create the SCEP profile first</h4>
      <p className="text-xs text-slate-500 mb-2">Mosyle: Management → Profiles → SCEP → Add New Profile.</p>
      <div className="bg-slate-50 rounded-lg p-3 mb-3">
        <CopyField label="URL" value={scepUrl} />
        <CopyField label="Subject" value="CN=%Email%" />
        <CopyField label="Challenge" value={cfg.scep_challenge} />
        <CopyField label="Key Size (in bits)" value="2048 — Mosyle's own default of 1024 is weak, change it" />
      </div>
      <p className="text-xs text-slate-500 mb-4">
        Subject = <span className={MONO}>CN=%Email%</span> (Mosyle's own variable substitution) means every
        issued cert's identity is the staff member's actual email — that's what shows up in the Sessions
        table on the Overview tab instead of an opaque device serial. Assign this profile to specific users (1:1), not
        just devices, or <span className={MONO}>%Email%</span> has nothing to resolve to.
      </p>

      <h4 className="font-semibold text-slate-800 text-sm mb-2">2. Feed it ClassGuard's CA</h4>
      <p className="text-xs text-slate-500 mb-4">
        Download the CA certificate from the Overview tab, then back in that same SCEP profile, use the
        "Create from Certificate…" button next to Fingerprint and upload it.
      </p>

      <h4 className="font-semibold text-slate-800 text-sm mb-2">3. Create the VPN profile</h4>
      <p className="text-xs text-slate-500 mb-2">Management → Profiles → VPN → Add New Profile.</p>
      <div className="bg-slate-50 rounded-lg p-3 mb-3">
        <CopyField label="Connection Type" value="IKEv2" />
        <CopyField label="Server" value={server} />
        <CopyField label="Machine Authentication" value="Certificate" />
        <CopyField label="Identity Certificate" value="Choose authentication certificate → the SCEP profile from step 1" />
      </div>

      <h4 className="font-semibold text-slate-800 text-sm mb-2">4. Assign both profiles to one test device first</h4>
      <p className="text-xs text-slate-500">
        Confirm it actually enrolls and connects (Sessions table on the Overview tab) before assigning more broadly.
      </p>
    </div>
  );
}

// ChromeOS — genuinely more involved than the Mac flow, not just a
// different console: a Chromebook doesn't talk to an arbitrary SCEP URL
// directly. Worth saying plainly rather than presenting this as equivalent
// effort to the Mosyle path.
function ChromeOsPanel({ cfg }) {
  const { data: vrrp } = useQuery({ queryKey: ['ha-vrrp'], queryFn: () => api.get('/ha/vrrp') });
  const server = vrrp?.vip_address || '(configure a VRRP VIP on the High Availability page first)';
  const scepUrl = `${window.location.origin}/scep/`;

  return (
    <div>
      <div className="bg-amber-50 border border-amber-200 rounded-lg p-3 mb-4 text-xs text-amber-800">
        Chromebooks don't enroll against a SCEP URL directly the way Macs/iPads do. Google requires
        installing its own <strong>Cloud Certificate Connector</strong> — a small Windows service, running
        somewhere on your network — that bridges Google's cloud to this SCEP server. Google is also
        migrating ChromeOS certificate provisioning to a newer Certificate Provisioning API through 2026,
        so verify the exact console steps against Google's current docs when you set this up.
      </div>

      <h4 className="font-semibold text-slate-800 text-sm mb-2">1. Install the Cloud Certificate Connector</h4>
      <p className="text-xs text-slate-500 mb-4">
        On a Windows host that can stay running and reach this SCEP server. Configure it with the SCEP
        values below (Google Admin console → Devices → Networks → Certificates).
      </p>
      <div className="bg-slate-50 rounded-lg p-3 mb-4">
        <CopyField label="SCEP URL" value={scepUrl} />
        <CopyField label="Challenge" value={cfg.scep_challenge} />
      </div>

      <h4 className="font-semibold text-slate-800 text-sm mb-2">2. Add the VPN network</h4>
      <p className="text-xs text-slate-500 mb-2">Google Admin console → Devices → Networks → add a Network → VPN.</p>
      <div className="bg-slate-50 rounded-lg p-3 mb-3">
        <CopyField label="Connection Type" value="IKEv2" />
        <CopyField label="Server" value={server} />
        <CopyField label="Authentication" value="User/Server certificate (reference the cert provisioned in step 1)" />
      </div>

      <h4 className="font-semibold text-slate-800 text-sm mb-2">3. Apply to an OU with one test device first</h4>
      <p className="text-xs text-slate-500">Confirm enrollment and connection before applying it to everyone.</p>
    </div>
  );
}

// Windows — two real paths depending on whether the district has any MDM
// for staff Windows laptops at all, which varies a lot more district to
// district than it does for Mac/iPad.
function WindowsPanel({ cfg }) {
  const { data: vrrp } = useQuery({ queryKey: ['ha-vrrp'], queryFn: () => api.get('/ha/vrrp') });
  const server = vrrp?.vip_address || '(configure a VRRP VIP on the High Availability page first)';
  const scepUrl = `${window.location.origin}/scep/`;
  const [mode, setMode] = useState('intune');

  const script = `# ClassGuard VPN setup — no MDM required. Run as Administrator.
# Downloads nothing itself — get scepclient.exe first from the SAME
# open-source project this server is built from (same supply-chain
# reasoning as ClassGuard's own server-side build):
#   https://github.com/micromdm/scep/releases/download/v2.3.0/scepclient-windows-amd64-v2.3.0.zip
# Extract scepclient.exe into this same folder before running this script.
# Also download the CA certificate from this VPN page first and save it
# next to this script as classguard-ca.pem.

$ServerUrl  = "${scepUrl}"
$Challenge  = "${cfg.scep_challenge || '<paste the Challenge value from above>'}"
$CaFingerprint = "${cfg.ca_info?.fingerprint || '<paste the CA fingerprint shown above>'}"
$VpnServer  = "${server}"
$Cn         = "$env:USERNAME@$env:USERDNSDOMAIN"   # identity for this device's cert

# 1. Enroll for a certificate against ClassGuard's SCEP server
.\\scepclient.exe -server-url $ServerUrl -challenge $Challenge -ca-fingerprint $CaFingerprint \`
  -cn $Cn -private-key .\\classguard-vpn.key -certificate .\\classguard-vpn.pem

# 2. Trust ClassGuard's CA, then import the issued cert
Import-Certificate -FilePath .\\classguard-ca.pem -CertStoreLocation Cert:\\LocalMachine\\Root
certutil -importPFX -p "" .\\classguard-vpn.pem  # adjust if scepclient wrote a PFX instead of separate cert/key

# 3. Create the VPN connection
Add-VpnConnection -Name "ClassGuard" -ServerAddress $VpnServer -TunnelType Ikev2 \`
  -AuthenticationMethod MachineCertificate -RememberCredential -Force

Write-Host "Done. Connect via Settings -> Network & internet -> VPN -> ClassGuard."
`;

  return (
    <div>
      <div className="mb-4">
        <Choice label="Device management" value={mode} onChange={setMode} options={[['intune', 'Has Intune (or similar MDM)'], ['manual', 'No MDM']]} />
      </div>

      {mode === 'intune' ? (
        <div>
          <h4 className="font-semibold text-slate-800 text-sm mb-2">1. SCEP certificate profile</h4>
          <p className="text-xs text-slate-500 mb-2">Intune: Devices → Configuration → Create → SCEP certificate profile.</p>
          <div className="bg-slate-50 rounded-lg p-3 mb-4">
            <CopyField label="SCEP Server URL" value={scepUrl} />
            <CopyField label="Subject name format" value="CN={{UserPrincipalName}}" />
            <CopyField label="Challenge" value={cfg.scep_challenge} />
            <CopyField label="Key size" value="2048" />
          </div>
          <h4 className="font-semibold text-slate-800 text-sm mb-2">2. VPN profile</h4>
          <p className="text-xs text-slate-500 mb-2">Devices → Configuration → Create → VPN, Windows 10 and later.</p>
          <div className="bg-slate-50 rounded-lg p-3 mb-3">
            <CopyField label="Connection type" value="IKEv2" />
            <CopyField label="Server address" value={server} />
            <CopyField label="Authentication method" value="Machine certificates — select the SCEP profile from step 1" />
          </div>
          <p className="text-xs text-slate-500">Assign both to one test device's group before wider rollout.</p>
        </div>
      ) : (
        <div>
          <p className="text-xs text-slate-500 mb-3">
            For districts without device management on staff Windows laptops — a script using
            scepclient, the same project ClassGuard's SCEP server is built from, rather than anything
            requiring a management policy server.
          </p>
          <button onClick={() => downloadText('classguard-vpn-setup.ps1', script)} className="btn-secondary mb-3">
            Download Setup Script
          </button>
          <p className="text-xs text-slate-500">
            Review it before running — it needs scepclient.exe (linked in the script's own comments) and
            the CA certificate downloaded from the Overview tab, both placed next to the script first.
          </p>
        </div>
      )}
    </div>
  );
}

function DeploymentInstructions({ cfg }) {
  const [platform, setPlatform] = useState('mac');
  return (
    <div className="card p-5">
      <h2 className="font-semibold text-slate-900 mb-1">Device Setup Instructions</h2>
      <p className="text-sm text-slate-500 mb-4">
        ClassGuard's SCEP server speaks a standard protocol any platform can enroll against. These are
        the platform-specific ways to actually point a device at it.
      </p>
      <div className="mb-5">
        <Choice label="Platform" value={platform} onChange={setPlatform}
          options={[['mac', 'macOS / iOS (Mosyle)'], ['chromeos', 'ChromeOS'], ['windows', 'Windows']]} />
      </div>
      {platform === 'mac' && <MosylePanel cfg={cfg} />}
      {platform === 'chromeos' && <ChromeOsPanel cfg={cfg} />}
      {platform === 'windows' && <WindowsPanel cfg={cfg} />}
    </div>
  );
}

function CaSection({ cfg }) {
  const qc = useQueryClient();
  const generate = useMutation({
    mutationFn: () => api.post('/vpn/generate-ca'),
    onSuccess:  () => qc.invalidateQueries({ queryKey: ['vpn-config'] }),
  });

  const download = () => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([cfg.ca_cert_pem], { type: 'application/x-pem-file' }));
    a.download = 'classguard-vpn-ca.pem';
    a.click();
  };

  return (
    <div className="card p-5">
      <h2 className="font-semibold text-slate-900 mb-3">Certificate Authority</h2>
      {!cfg.ca_cert_pem ? (
        <div>
          <p className="text-xs text-slate-500 mb-3">
            ClassGuard generates and owns this CA itself — Mosyle never had one to export
            (its SCEP profile only points devices at a SCEP server; see Device Setup).
            The SCEP server issues client certs from this CA, and the VPN server trusts it directly.
          </p>
          <button onClick={() => generate.mutate()} disabled={generate.isPending} className="btn-primary">
            {generate.isPending ? 'Generating…' : 'Generate CA'}
          </button>
        </div>
      ) : (
        <div>
          <div className="grid md:grid-cols-2 gap-4 text-sm mb-3">
            <div>
              <div className="text-xs text-slate-500">Expires</div>
              <div className="text-slate-800">{cfg.ca_info ? new Date(cfg.ca_info.notAfter).toLocaleDateString() : '—'}</div>
            </div>
            <div className="min-w-0">
              <div className="text-xs text-slate-500">Fingerprint (SHA-256)</div>
              <div className={`${MONO} text-slate-800 truncate`}>{cfg.ca_info?.fingerprint || '—'}</div>
            </div>
          </div>
          <div className="flex gap-2">
            <button onClick={download} className="btn-secondary">Download CA Certificate</button>
            <button
              onClick={async () => { if (await ask({ title: 'Rotate the CA?', text: 'Rotating invalidates every certificate already issued to staff devices.', action: 'Rotate CA' })) generate.mutate(); }}
              disabled={generate.isPending}
              className="btn-secondary text-red-700"
            >
              {generate.isPending ? 'Rotating…' : 'Rotate CA'}
            </button>
          </div>
          <p className="text-xs text-slate-500 mt-2">
            Download this and feed it into Mosyle's SCEP profile "Create from Certificate…" button
            (Fingerprint field) so devices can verify they're talking to the right server.
          </p>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// VPN Profiles — each carries its own subnet restriction and is assignable
// to a user or group. The connecting cert's CN is matched against a real
// ClassGuard user by email (every platform panel above already sets the
// cert's identity to the user's email), so assignment reuses the same
// Groups feature already used for RADIUS/content policies elsewhere.
// ---------------------------------------------------------------------------

function ProfileModal({ initial, onSave, onCancel, isPending }) {
  const [name, setName] = useState(initial?.name || '');
  const [subnetsText, setSubnetsText] = useState((initial?.restrict_to_subnets || []).join(', '));

  return (
    <div className="flex flex-col gap-3">
      <Field label="Name">
        <input className={INPUT} value={name} onChange={e => setName(e.target.value)} placeholder="e.g. IT Team" />
      </Field>
      <Field label="Restrict access to subnets" hint="comma-separated CIDRs — leave empty for full network access">
        <input className={INPUT} value={subnetsText} onChange={e => setSubnetsText(e.target.value)}
          placeholder="192.168.1.0/24, 10.0.5.0/24" />
      </Field>
      <div className="flex justify-end gap-2 mt-2">
        <button onClick={onCancel} className="btn-secondary">Cancel</button>
        <button
          onClick={() => onSave({
            name,
            restrict_to_subnets: subnetsText.split(',').map(s => s.trim()).filter(Boolean),
          })}
          disabled={isPending || !name.trim()}
          className="btn-primary"
        >
          {isPending ? 'Saving…' : 'Save'}
        </button>
      </div>
    </div>
  );
}

function AssignmentsModal({ profile, onClose }) {
  const qc = useQueryClient();
  const [target, setTarget] = useState('user');
  const [userSearch, setUserSearch] = useState('');
  const [userId, setUserId] = useState('');
  const [groupId, setGroupId] = useState('');

  const { data: assignments = [] } = useQuery({
    queryKey: ['vpn-profile-assignments', profile.id],
    queryFn:  () => api.get(`/vpn/profiles/${profile.id}/assignments`),
  });
  const { data: users = [] } = useQuery({
    queryKey: ['vpn-assignment-user-search', userSearch],
    queryFn:  () => api.get(`/users?search=${encodeURIComponent(userSearch)}&limit=20`).then(r => r.users),
    enabled:  target === 'user' && userSearch.length > 1,
  });
  const { data: groups = [] } = useQuery({
    queryKey: ['groups'],
    queryFn:  () => api.get('/groups'),
    enabled:  target === 'group',
  });

  const invalidate = () => {
    qc.invalidateQueries({ queryKey: ['vpn-profile-assignments', profile.id] });
    qc.invalidateQueries({ queryKey: ['vpn-profiles'] }); // assignment_count badge lives there
  };

  const add = useMutation({
    mutationFn: () => api.post(`/vpn/profiles/${profile.id}/assignments`, {
      user_id:  target === 'user'  ? userId  || null : null,
      group_id: target === 'group' ? groupId || null : null,
    }),
    onSuccess: () => { invalidate(); setUserId(''); setGroupId(''); setUserSearch(''); },
  });
  const remove = useMutation({
    mutationFn: id => api.delete(`/vpn/assignments/${id}`),
    onSuccess:  invalidate,
  });

  return (
    <Modal title={`Assignments — ${profile.name}`} onClose={onClose}>
      <p className="text-xs text-slate-500 mb-3">
        Anyone connecting whose certificate identity (email) matches a user assigned here, directly or via
        a group, gets this profile. Everyone else falls back to the default profile.
      </p>

      <div className="bg-slate-50 rounded-lg p-3 mb-4">
        <div className="flex gap-2 mb-2">
          <select className={SELECT + ' w-32'} value={target} onChange={e => setTarget(e.target.value)}>
            <option value="user">User</option>
            <option value="group">Group</option>
          </select>
          {target === 'user' ? (
            <input className={INPUT} value={userSearch} onChange={e => setUserSearch(e.target.value)} placeholder="Search by name or email…" />
          ) : (
            <select className={SELECT} value={groupId} onChange={e => setGroupId(e.target.value)}>
              <option value="">Select a group…</option>
              {groups.map(g => <option key={g.id} value={g.id}>{g.name}</option>)}
            </select>
          )}
        </div>
        {target === 'user' && users.length > 0 && (
          <select className={SELECT + ' mb-2'} value={userId} onChange={e => setUserId(e.target.value)}>
            <option value="">Select a user…</option>
            {users.map(u => <option key={u.id} value={u.id}>{u.full_name} ({u.email})</option>)}
          </select>
        )}
        <div className="flex justify-end">
          <button
            onClick={() => add.mutate()}
            disabled={add.isPending || (target === 'user' ? !userId : !groupId)}
            className="btn-primary"
          >
            {add.isPending ? 'Adding…' : 'Add'}
          </button>
        </div>
      </div>

      <div className="divide-y divide-slate-100">
        {assignments.map(a => (
          <div key={a.id} className="flex items-center justify-between py-2 text-sm">
            <span className="text-slate-700">
              {a.user_id ? `${a.user_name} (${a.user_email})` : `Group: ${a.group_name}`}
            </span>
            <button onClick={() => remove.mutate(a.id)} className="text-xs text-red-600 hover:underline">Remove</button>
          </div>
        ))}
        {!assignments.length && <p className="text-sm text-slate-500 py-4 text-center">No one assigned yet — this profile is unused.</p>}
      </div>
    </Modal>
  );
}

function ProfilesSection() {
  const qc = useQueryClient();
  const [modal, setModal] = useState(null); // { mode: 'create'|'edit', profile? } | null
  const [assignProfile, setAssignProfile] = useState(null);

  const { data: profiles = [] } = useQuery({
    queryKey: ['vpn-profiles'],
    queryFn:  () => api.get('/vpn/profiles'),
  });

  const invalidate = () => qc.invalidateQueries({ queryKey: ['vpn-profiles'] });

  const create = useMutation({
    mutationFn: form => api.post('/vpn/profiles', form),
    onSuccess:  () => { invalidate(); setModal(null); },
  });
  const update = useMutation({
    mutationFn: ({ id, ...form }) => api.put(`/vpn/profiles/${id}`, form),
    onSuccess:  () => { invalidate(); setModal(null); },
  });
  const makeDefault = useMutation({
    mutationFn: id => api.post(`/vpn/profiles/${id}/make-default`),
    onSuccess:  invalidate,
  });
  const remove = useMutation({
    mutationFn: id => api.delete(`/vpn/profiles/${id}`),
    onSuccess:  invalidate,
    onError:    err => tell('Failed to delete profile', err.message),
  });

  return (
    <div>
      <PageActions><button onClick={() => setModal({ mode: 'create' })} className="btn-primary">New Profile</button></PageActions>
      <p className="text-sm text-slate-500 mb-4">
        Different subnet access for different people, such as a broader "IT Team" profile beside a
        more restricted default for everyone else. Chosen by the email in the connecting certificate.
      </p>
      <div className="table-card">
        <table>
          <thead>
            <tr>{['Name', 'Restricted Subnets', 'Assigned', ''].map(h => <th key={h}>{h}</th>)}</tr>
          </thead>
          <tbody>
            {profiles.map(p => (
              <tr key={p.id}>
                <td className="text-slate-800 font-medium">
                  {p.name}
                  {p.is_default && <span className="ml-2 font-normal text-slate-500">Default</span>}
                </td>
                <td>
                  {p.restrict_to_subnets?.length ? <span className={MONO}>{p.restrict_to_subnets.join(', ')}</span> : 'Full network access'}
                </td>
                <td>
                  {p.is_default ? 'Everyone else' : `${p.assignment_count} ${p.assignment_count === '1' ? 'assignment' : 'assignments'}`}
                </td>
                <td className="text-right">
                  <RowMenu label={p.name} items={[
                    { label: 'Edit', onClick: () => setModal({ mode: 'edit', profile: p }) },
                    !p.is_default && { label: 'Assignments', onClick: () => setAssignProfile(p) },
                    !p.is_default && { label: 'Make Default', onClick: () => makeDefault.mutate(p.id) },
                    !p.is_default && { label: 'Delete', danger: true, onClick: async () => {
                      if (await ask({ title: `Delete "${p.name}"?`, text: 'Anyone assigned to it falls back to the default profile.' })) remove.mutate(p.id);
                    } },
                  ]} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {modal && (
        <Modal title={modal.mode === 'create' ? 'New VPN Profile' : `Edit ${modal.profile.name}`} onClose={() => setModal(null)}>
          <ProfileModal
            initial={modal.profile}
            isPending={create.isPending || update.isPending}
            onCancel={() => setModal(null)}
            onSave={form => modal.mode === 'create' ? create.mutate(form) : update.mutate({ id: modal.profile.id, ...form })}
          />
        </Modal>
      )}
      {assignProfile && <AssignmentsModal profile={assignProfile} onClose={() => setAssignProfile(null)} />}
    </div>
  );
}

export default function VpnPage() {
  const qc = useQueryClient();
  const [form, setForm] = useState(null);
  const [tab, setTab] = useState('Overview');

  const { data: cfgData } = useQuery({
    queryKey: ['vpn-config'],
    queryFn:  () => api.get('/vpn/config'),
  });

  const { data: sessions = [], isFetching } = useQuery({
    queryKey: ['vpn-sessions'],
    queryFn:  () => api.get('/vpn/sessions'),
    refetchInterval: 30_000,
  });

  const save = useMutation({
    mutationFn: () => api.put('/vpn/config', form || cfgData),
    onSuccess:  () => { qc.invalidateQueries({ queryKey: ['vpn-config'] }); setForm(null); },
  });

  const cfg = form || cfgData || {};
  const set = (k, v) => setForm(p => ({ ...(p || cfgData), [k]: v }));

  const active = sessions.filter(s => !s.disconnected_at);

  return (
    <div className="p-6 max-w-7xl mx-auto">
      <PageHeader title="VPN">Lets staff reach the school network from home.</PageHeader>

      <Tabs tabs={['Overview', 'Profiles', 'Device Setup']} value={tab} onChange={setTab} />

      {tab === 'Profiles' && <ProfilesSection />}
      {tab === 'Device Setup' && cfgData && <DeploymentInstructions cfg={cfg} />}
      {tab === 'Overview' && cfgData && (
      <div className="space-y-5">
      <div className="grid lg:grid-cols-2 gap-5 items-start">
      <div className="card p-5">
        <h2 className="font-semibold text-slate-900 mb-3">Configuration</h2>

        <label className="flex items-center gap-2 text-sm text-slate-700 cursor-pointer mb-3">
          <input type="checkbox" className="w-4 h-4 rounded"
            checked={cfg.enabled === true}
            onChange={e => set('enabled', e.target.checked)} />
          Enable VPN server
        </label>

        <label className="flex items-center gap-2 text-sm text-slate-700 cursor-pointer mb-4">
          <input type="checkbox" className="w-4 h-4 rounded"
            checked={cfg.scep_enabled === true}
            disabled={!cfg.ca_cert_pem}
            onChange={e => set('scep_enabled', e.target.checked)} />
          Enable SCEP server {!cfg.ca_cert_pem && <span className="text-xs text-slate-500">(generate a CA first)</span>}
        </label>

        <div className="grid sm:grid-cols-2 gap-4 mb-4">
          <div>
            <label className="text-xs font-medium text-slate-600 block">Client IP pool (CIDR)</label>
            <p className="text-xs text-slate-500 mt-0.5 mb-1">Carved out for VPN clients only — not served by Kea/DHCP.</p>
            <input className={INPUT} value={cfg.client_subnet || ''} placeholder="10.99.99.0/24"
              onChange={e => set('client_subnet', e.target.value)} />
          </div>
          <ListEditor
            label="DNS servers pushed to clients"
            hint="comma-separated — usually ClassGuard's own DNS engine address"
            values={cfg.dns_servers}
            placeholder="192.168.1.10"
            onChange={v => set('dns_servers', v)}
          />
        </div>

        <div className="flex justify-end">
          <button onClick={() => save.mutate()} disabled={save.isPending} className="btn-primary">
            {save.isPending ? 'Saving…' : 'Save VPN Configuration'}
          </button>
        </div>
      </div>
      <CaSection cfg={cfg} />
      </div>

      <div>
        <SectionHeader title="Sessions">{isFetching ? 'Refreshing…' : `${active.length} active`}</SectionHeader>
        <div className="table-card">
          <table>
            <thead>
              <tr>{['Identity', 'Profile', 'IP', 'Status', 'Connected', 'Bytes In/Out'].map(h => <th key={h}>{h}</th>)}</tr>
            </thead>
            <tbody>
            {sessions.map(s => (
              <tr key={s.id}>
                <td className={MONO}>{s.cert_cn}</td>
                <td>{s.profile_name || '—'}</td>
                <td className={MONO}>{s.assigned_ip || '—'} <span className="text-slate-500">({s.real_ip || '—'})</span></td>
                <td>
                  {s.disconnected_at ? <Status kind="off">Disconnected</Status> : <Status kind="good">Connected</Status>}
                </td>
                <td className="text-slate-500">{new Date(s.connected_at).toLocaleString()}</td>
                <td className={MONO}>{s.bytes_in} / {s.bytes_out}</td>
              </tr>
            ))}
            {!sessions.length && (
              <tr><td colSpan={6} className="text-center text-slate-500">No sessions yet.</td></tr>
            )}
            </tbody>
          </table>
        </div>
      </div>
      </div>
      )}
    </div>
  );
}
