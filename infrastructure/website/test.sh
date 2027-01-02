#!/bin/bash
# The website's nginx under many requests at once, in front of a small stand-in for
# the API: connections are used again, new live connections have a limit, and the API
# is found again at another address. Needs Docker and ports of its own; about a minute.
set -euo pipefail
cd "$(dirname "$0")/../.."
NGINX=$(sed -n 's/^FROM \(nginx:[^ ]*\).*/\1/p' frontend/Dockerfile)
NODE=$(sed -n 's/^FROM \(node:[^ ]*\).*/\1/p' frontend/Dockerfile)
ID=cgweb$$
WORK=$(mktemp -d)
trap 'docker rm -f $ID-api $ID-web $ID-other >/dev/null 2>&1; docker network rm $ID >/dev/null 2>&1; rm -rf "$WORK"; true' EXIT
ok() { echo "ok      $1"; }
fail() { echo "NOT OK  $1"; docker logs --tail 5 $ID-web 2>&1 | cut -c1-300; exit 1; }

cat > "$WORK/api.js" <<'JS'
const server = require('http').createServer((req, res) => res.end(JSON.stringify({ opened, connection: req.headers.connection || '' })));
let opened = 0;
server.on('connection', () => { opened++; });
server.on('upgrade', (req, socket) => { socket.on('error', () => {}); socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n'); });
server.keepAliveTimeout = 75_000;
server.listen(3001);
JS
cat > "$WORK/ask.js" <<'JS'
// ask.js <how many> <path> [upgrade]: prints how often each status came back, and the last answer
const http = require('http');
const [count, path, upgrade] = process.argv.slice(2);
const agent = new http.Agent({ keepAlive: !upgrade, maxSockets: 40 });
const seen = {};
let left = Number(count), body = '';
const one = () => new Promise((resolve) => {
  const done = (status) => { seen[status] = (seen[status] || 0) + 1; resolve(); };
  const req = http.get({ host: 'web', path, agent, headers: { host: '192.0.2.1', ...(upgrade && { connection: 'Upgrade', upgrade: 'websocket' }) } }, (res) => {
    let text = ''; res.on('data', d => { text += d; }).on('end', () => { if (res.statusCode === 200) body = text; done(res.statusCode); });
  });
  req.on('upgrade', (res, socket) => { socket.destroy(); done(res.statusCode); }).on('error', err => done(err.code));
});
Promise.all(Array.from({ length: 40 }, async () => { while (left-- > 0) await one(); })).then(() => { console.log(JSON.stringify(seen), body); process.exit(); });
JS
for n in "privkey fullchain" "node-key node"; do
  openssl req -x509 -newkey rsa:2048 -nodes -days 2 -subj /CN=test -keyout "$WORK/${n% *}.pem" -out "$WORK/${n#* }.pem" 2>/dev/null
done

api() { docker run -d --name $ID-api --network $ID --network-alias api -v "$WORK:/work:ro" "$NODE" node /work/api.js >/dev/null; }
ask() { docker run --rm --network $ID -v "$WORK:/work:ro" "$NODE" node /work/ask.js "$@"; }
address() { docker inspect -f '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}' $ID-api; }

docker network create $ID >/dev/null
# Before the API, as a name that isn't there yet must not stop it.
docker run -d --name $ID-web --network $ID --network-alias web -e CLASSGUARD_HOST=web.test -e VRRP_VIP= -e CLASSGUARD_DOMAIN= \
  -v "$PWD/frontend/nginx.conf:/etc/nginx/templates/default.conf.template:ro" -v "$PWD/frontend/nginx-main.conf:/etc/nginx/nginx.conf:ro" \
  -v "$PWD/frontend/security-headers.conf:/etc/nginx/security-headers.conf:ro" -v "$WORK:/etc/nginx/certs:ro" "$NGINX" >/dev/null
sleep 2
[ "$(docker inspect -f '{{.State.Running}}' $ID-web)" = true ] || fail "starts without the API"
ok "starts without the API"
wait_for_api() { for _ in $(seq 25); do case "$(ask 1 /api/x)" in '{"200":1}'*) return 0;; esac; sleep 1; done; return 1; }
api; wait_for_api || fail "finds the API once it is there"; ok "finds the API once it is there"

out=$(ask 20000 /api/x)
[[ $out == '{"200":20000}'* ]] || fail "answers 20,000 requests: $out"
opened=$(sed 's/.*"opened":\([0-9]*\).*/\1/' <<<"$out")
[ "$opened" -lt 2000 ] || fail "uses connections again: $opened for 20,000 requests"
ok "uses connections again ($opened for 20,000 requests)"
[[ $out == *'"connection":""'* ]] || fail "no Connection header: $out"

[[ $(ask 100 "/socket.io/?transport=websocket" upgrade) == '{"101":100}'* ]] || fail "web sockets are passed on"
ok "web sockets are passed on"
out=$(ask 15000 "/socket.io/?transport=polling")
[[ $out == *'"429":'* ]] || fail "new live connections have a limit: $out"
[ "$(sed 's/.*"200":\([0-9]*\).*/\1/' <<<"$out")" -ge 9800 ] || fail "a whole school can connect at once: $out"
ok "new live connections have a limit, and a whole school fits"
[[ $(ask 500 "/socket.io/?transport=polling&sid=abc") == '{"200":500}'* ]] || fail "those already connected go on"
[[ $(ask 500 /api/x) == '{"200":500}'* ]] || fail "other requests go on"
ok "those already connected and other requests go on"

before=$(address); docker rm -f $ID-api >/dev/null
docker run -d --name $ID-other --network $ID "$NODE" sleep 300 >/dev/null # takes the old address
api; [ "$(address)" != "$before" ] || fail "the API has another address"
wait_for_api || fail "finds the API at its new address"; ok "finds the API at its new address"
