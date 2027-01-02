import { drawUnblockAnswers } from '../lib/unblockAnswers.js';

const params       = new URLSearchParams(window.location.search);
const reason       = params.get('reason') || 'policy';
// In front of a page that was already open (content-script.js), not instead of it.
const covering     = params.has('open') && window.top !== window;
if (covering) window.parent.postMessage('cg-cover-ready', '*');

// The address that was blocked, never the page before it (document.referrer).
// Most rules put it after the # (see rules.js), and the service worker knows
// the rest. site is set when the page was already open and the extension left it.
const hostOf = (url) => { try { return new URL(url).hostname || null; } catch { return null; } };
let address = params.get('site') ? `https://${params.get('site')}/` : window.location.hash.slice(1);
let domain = hostOf(address);
const domainReady = domain ? Promise.resolve() : chrome.runtime.sendMessage({ type: 'CG_BLOCKED_ADDRESS' })
  .then((reply) => { address = reply?.url; domain = hostOf(address); }).catch(() => {});

// The page never opened, so nothing else can report it. Once per try: not when
// the student reloads this page or comes back to it. Addresses made of numbers
// are already reported as they're opened.
domainReady.then(() => {
  const [visit] = performance.getEntriesByType('navigation');
  if (!domain || reason === 'direct-ip' || reason === 'wait' || window.top !== window || visit?.type !== 'navigate') return;
  chrome.runtime.sendMessage({ type: 'CG_BLOCKED_VISIT', url: address, reason }).catch(() => {});
});

const CONFIGS = {
  lesson: {
    emoji:   '📚',
    cls:     'lesson',
    badge:   'Active Lesson',
    heading: 'Website Not Allowed During Lesson',
    message: 'Your teacher has limited which websites can be used during this lesson.',
  },
  penalty: {
    emoji:   '⚠️',
    cls:     'penalty',
    badge:   'Internet Restricted',
    heading: 'Your Internet Access Is Restricted',
    message: 'A teacher has temporarily limited your browser activity. Please see your teacher for more information.',
  },
  lockdown: {
    emoji:   '🔒',
    cls:     'lesson',
    badge:   'Locked Test in Progress',
    heading: 'Browser Locked for a Test',
    message: 'Your teacher has locked your browser to a test page. Other sites are unavailable until the test ends.',
  },
  'google-lens': {
    emoji:   '🛡️',
    cls:     'policy',
    badge:   'Blocked by Policy',
    heading: 'Google Lens Is Turned Off',
    message: 'Your school has turned off searching with images. You can still search Google with words.',
  },
  // Not blocked: it is asked about again in a moment (siteLists.js).
  wait: {
    emoji:   '⏳',
    cls:     'policy',
    badge:   'One Moment',
    heading: 'Too Many Websites at Once',
    message: 'This page opens by itself in a few seconds.',
  },
  policy: {
    emoji:   '🛡️',
    cls:     'policy',
    badge:   'Blocked by Policy',
    heading: 'This Site Is Blocked',
    message: "This website is blocked by your school's internet safety policy.",
  },
};

const cfg = CONFIGS[reason] || CONFIGS.policy;

// Set base content immediately (no flash)
document.getElementById('badge').textContent = cfg.badge;
document.getElementById('badge').classList.add(cfg.cls);
document.getElementById('heading').textContent = cfg.heading;
document.getElementById('message').textContent  = covering
  ? `${cfg.message} This page is still open, and comes back when it's allowed again.` : cfg.message;

if (reason === 'lesson' || reason === 'penalty' || reason === 'lockdown') {
  document.getElementById('icon').textContent = cfg.emoji;
  document.getElementById('icon').classList.add(cfg.cls);
  document.getElementById('icon').style.display = 'flex';
} else {
  document.getElementById('classguard-logo').style.display = 'block';
}

domainReady.then(() => {
  if (!domain) return;
  const el = document.getElementById('domain');
  el.textContent = domain;
  el.style.display = 'inline-block';
});

// The service worker opens the address it noted itself. The one in this page's
// own address could come from any website.
if (reason === 'wait' && window.top === window) {
  setTimeout(() => chrome.runtime.sendMessage({ type: 'CG_OPEN_AGAIN' }).catch(() => {}), 12_000);
}

// The answer to a request, when this is the page the student is looking at.
chrome.runtime.onMessage.addListener((msg, sender, respond) => {
  if (msg.type !== 'CG_UNBLOCK_ANSWERS') return;
  chrome.tabs.getCurrent((tab) => {
    if (tab?.id !== msg.tabId) return;
    drawUnblockAnswers(msg.answers);
    respond({ shown: true });
  });
  return true;
});

// Toggle the reason textarea visible when button is clicked
// Listeners, because Chrome ignores onclick in an extension's page.
document.getElementById('unblock-btn').addEventListener('click', () => {
  const form = document.getElementById('unblock-form');
  form.style.display = form.style.display === 'block' ? 'none' : 'block';
  if (form.style.display === 'block') {
    document.getElementById('req-reason').focus();
  }
});

document.getElementById('submit-req').addEventListener('click', () => {
  const reasonText = document.getElementById('req-reason').value.trim();
  const btn = document.getElementById('submit-req');
  btn.disabled = true;
  btn.textContent = 'Sending…';

  chrome.runtime.sendMessage({ type: 'CG_REQUEST_UNBLOCK', domain, reason: reasonText }, (resp) => {
    btn.textContent = 'Send Request';
    const resultEl = document.getElementById('req-result');
    if (chrome.runtime.lastError || resp?.error) {
      btn.disabled = false;
      resultEl.textContent = resp?.error || 'Request failed. Please try again.';
      resultEl.className = 'err';
      resultEl.style.display = 'block';
    } else {
      resultEl.textContent = 'Request sent. You\'ll see the answer here in Chrome.';
      resultEl.className = 'ok';
      resultEl.style.display = 'block';
      btn.disabled = true;
      document.getElementById('unblock-btn').disabled = true;
    }
  });
});

document.getElementById('code-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const code = document.getElementById('code').value.trim();
  if (!code) return;
  const btn = document.getElementById('use-code');
  const result = document.getElementById('code-result');
  btn.disabled = true;
  result.textContent = '';
  const reply = await chrome.runtime.sendMessage({ type: 'CG_VERIFY_OVERRIDE', code, domain, url: address }).catch(() => null);
  if (reply?.valid) {
    result.className = 'ok';
    result.textContent = 'Opening the site…'; // a cover goes away by itself
    return;
  }
  btn.disabled = false;
  result.textContent = reply?.error || 'That didn\'t work. Please try again.';
});

// Apply branding and decide whether to show the unblock button
chrome.storage.local.get(['cg_branding', 'cg_policy'], ({ cg_branding: branding, cg_policy: policy }) => {
  // Color theming
  if (branding?.primary_color) {
    document.documentElement.style.setProperty('--primary',      branding.primary_color);
    document.documentElement.style.setProperty('--primary-light', branding.primary_color + '22');
    document.documentElement.style.setProperty('--primary-text',  branding.primary_color);
  }

  // School logo (policy blocks only)
  if (branding?.logo && reason !== 'lesson' && reason !== 'penalty' && reason !== 'lockdown') {
    const img = document.getElementById('school-logo');
    img.src = branding.logo;
    img.style.display = 'block';
    document.getElementById('classguard-logo').style.display = 'none';
  }

  // School name
  if (branding?.school_name) {
    document.getElementById('school-name').textContent = branding.school_name;
    document.getElementById('footer').textContent = `ClassHawk — ${branding.school_name}`;
  }

  // Custom block message (policy-specific overrides district message)
  if (reason === 'policy') {
    const customMsg = policy?.block_page_message || branding?.message;
    if (customMsg) document.getElementById('message').textContent = customMsg;
  }

  // Contact email
  if (branding?.contact_email) {
    const el = document.getElementById('contact');
    el.innerHTML = `If you believe this is an error, contact IT at <a href="mailto:${branding.contact_email}">${branding.contact_email}</a>.`;
    el.style.display = 'block';
  }

  // The staff filter has its own requests, and no codes.
  const staff = policy?.staff === true;

  // Unblock request button — policy blocks only, based on OU and setting
  if (reason === 'policy') {
    const who = staff ? 'all' : branding?.unblock_requests_who || 'all';
    if (who !== 'off') {
      const studentOu = policy?.google_ou || '';
      // If "staff" mode, only show button for OUs that don't look like student OUs.
      // The simplest heuristic: show unless "staff" mode AND the OU contains /student (case-insensitive).
      const isStudentOu = /\/student/i.test(studentOu);
      const allowed = who === 'all' || (who === 'staff' && !isStudentOu);
      if (allowed) {
        domainReady.then(() => {
          if (domain) document.getElementById('unblock-wrap').style.display = 'block';
        });
      }
    }
  }

  // A code opens what the policy blocks, not a lesson or a locked test.
  if (reason === 'policy' && !staff && branding?.override_codes_enabled !== false) {
    domainReady.then(() => { if (domain) document.getElementById('code-wrap').style.display = 'block'; });
  }

  // Lesson mode — show allowed domains
  if (reason === 'lesson') {
    // A class that blocks some sites has no list of allowed ones.
    const domains = policy?.mode === 'lesson' ? policy.lessonAllowDomains || policy.resolvedAllowDomains || [] : [];
    if (domains.length > 0) {
      const container = document.getElementById('allowed-list');
      const list      = document.getElementById('allowed-items');
      domains.forEach((d) => {
        const li = document.createElement('li');
        li.textContent = d;
        list.appendChild(li);
      });
      container.style.display = 'block';
    }
  }
});
