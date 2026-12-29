#!/bin/sh
# Runs one scepserver per certificate authority: VPN (VPN page) and Wi-Fi
# devices (RADIUS / NAC > Certificates). They are separate on purpose, see
# backend/src/services/ca.js. Each follows its settings: it starts when an
# admin turns it on, and restarts or stops within 30 seconds of a change.

# serve NAME BOOTSTRAP_PATH PORT [extra scepserver flags...]
serve() {
  name="$1"; url="http://api:3001/api/v1/$2"; port="$3"; shift 3
  dir="/depot/$name"; pid=""; running=""; want=""

  while true; do
    # While the API is unreachable, leave whatever is running alone.
    if cfg="$(curl -fsS -H "X-Internal-Secret: ${INTERNAL_SECRET}" "$url")"; then
      want=""
      # scepserver accepts everyone when the challenge is empty, so insist on one.
      if printf '%s' "$cfg" | jq -e '.enabled and .ca_cert_pem and .ca_private_key_pem and ((.scep_challenge // "") != "")' >/dev/null; then
        want="$(printf '%s' "$cfg" | sha256sum)"
      fi

      if [ "$want" != "$running" ]; then
        if [ -n "$pid" ]; then kill "$pid" 2>/dev/null; wait "$pid" 2>/dev/null; pid=""; fi
        rm -rf "$dir"
        if [ -n "$want" ]; then
          mkdir -p "$dir"
          printf '%s' "$cfg" | jq -r .ca_cert_pem > "$dir/ca.pem"
          (umask 077; printf '%s' "$cfg" | jq -r .ca_private_key_pem > "$dir/ca.key")
          challenge="$(printf '%s' "$cfg" | jq -r .scep_challenge)"
          # This folder doesn't outlive the container. Start serial numbers at a
          # random point so that two certificates never share one.
          printf '10%s\n' "$(od -An -N7 -tx1 /dev/urandom | tr -d ' \n')" > "$dir/serial"
          echo "scep/$name: starting"
        else
          echo "scep/$name: turned off"
        fi
        running="$want"
      fi
    fi

    if [ -n "$running" ] && { [ -z "$pid" ] || ! kill -0 "$pid" 2>/dev/null; }; then
      # -allowrenew 0: otherwise a wiped device, or someone's second device,
      # is refused until the first certificate is about to expire.
      scepserver -port "$port" -depot "$dir" -challenge "$challenge" -allowrenew 0 "$@" &
      pid=$!
    fi
    sleep 30
  done
}

trap 'exit 0' TERM INT

# Long lifetimes, because devices don't renew these by themselves. Access is
# still checked on every connection.
serve vpn  vpn/scep-bootstrap                 8080 -crtvalid 730 &
serve wifi radius/certificates/scep-bootstrap 8081 -crtvalid 1825 -csrverifierexec /verify-wifi-request.sh &
wait
