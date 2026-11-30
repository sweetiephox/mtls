#!/usr/bin/env bash
# End-to-end test over real HTTPS: an mtls server, a Caddy built with the plugin, and
# curl presenting client certificates. Needs bash, curl, openssl.
#
#   scripts/e2e.sh <mtls binary> <caddy binary>
set -euo pipefail
MTLS=$(cd "$(dirname "$1")" && pwd)/$(basename "$1")
CADDY=$(cd "$(dirname "$2")" && pwd)/$(basename "$2")
W=$(mktemp -d)
trap 'kill $(jobs -p) 2>/dev/null || true; wait 2>/dev/null || true; rm -rf "$W"' EXIT
cd "$W"
export MTLS_DATA=$W/data MTLS_PASSPHRASE_FILE=$W/pass XDG_DATA_HOME=$W/xdg XDG_CONFIG_HOME=$W/xdg
printf 'e2e passphrase only\n' > pass
fail() { echo "FAIL: $*" >&2; echo "--- caddy log" >&2; tail -20 caddy.log >&2 || true; exit 1; }

"$MTLS" init -name "e2e CA" >/dev/null
"$MTLS" user add alice -groups dev >/dev/null
"$MTLS" caddy-token > token
pem() { # user label -> user.crt / user.key
  out=$("$MTLS" cert issue "$1" -label "$2" -out "$1.p12")
  pw=$(sed -n 's/^p12 password (shown once): //p' <<<"$out")
  openssl pkcs12 -legacy -in "$1.p12" -passin "pass:$pw" -nokeys -clcerts -out "$1.crt" 2>/dev/null ||
    openssl pkcs12 -in "$1.p12" -passin "pass:$pw" -nokeys -clcerts -out "$1.crt"
  openssl pkcs12 -legacy -in "$1.p12" -passin "pass:$pw" -nocerts -nodes -out "$1.key" 2>/dev/null ||
    openssl pkcs12 -in "$1.p12" -passin "pass:$pw" -nocerts -nodes -out "$1.key"
  sed -n 's/^issued \([0-9a-f]*\).*/\1/p' <<<"$out" > "$1.serial"
}
pem root laptop
pem alice laptop

cat > Caddyfile <<CF
{
	admin off
	local_certs
	skip_install_trust
	http_port 28080
	https_port 28443
	mtls {
		server http://127.0.0.1:27443
		token_file $W/token
	}
}
app.localhost {
	mtls
	respond "user={http.request.header.X-mTLS-Username} groups={http.request.header.X-mTLS-Groups}"
}
ops.localhost {
	mtls ops
	respond "ops"
}
part.localhost {
	mtls /private/* dev
	respond "user=[{http.request.header.X-mTLS-Username}]"
}
panel.localhost {
	mtls_panel
}
CF

"$MTLS" serve -listen 127.0.0.1:27443 > serve.log 2>&1 &
for _ in $(seq 50); do curl -sf http://127.0.0.1:27443/readyz >/dev/null && break; sleep 0.2; done
"$CADDY" run --config Caddyfile > caddy.log 2>&1 &
for _ in $(seq 100); do curl -sk -o /dev/null --resolve app.localhost:28443:127.0.0.1 https://app.localhost:28443/ && break; sleep 0.2; done

req() { # host path user [extra curl args] -> "code body"
  local host=$1 path=$2 who=$3; shift 3
  local cert=()
  [ "$who" != - ] && cert=(--cert "$who.crt" --key "$who.key")
  curl -sk --resolve "$host:28443:127.0.0.1" "${cert[@]}" "$@" -w ' %{http_code}' "https://$host:28443$path"
}
expect() { # description, want-substring, actual
  [[ "$3" == *"$2"* ]] || fail "$1: want '$2', got '$3'"
  echo "ok   $1"
}

expect "no certificate refused"          " 403"                      "$(req app.localhost / -)"
expect "known certificate passes"        "user=alice groups=dev 200" "$(req app.localhost / alice)"
expect "spoofed headers replaced"        "user=alice groups=dev 200" "$(req app.localhost / alice -H 'X-mTLS-Username: root' -H 'X-mTLS-Groups: sudo')"
expect "group gate refuses"              " 403"                      "$(req ops.localhost / alice)"
expect "public path, spoof stripped"     "user=[] 200"               "$(req part.localhost /pub - -H 'X-mTLS-Username: root')"
expect "gated path needs a certificate"  " 403"                      "$(req part.localhost /private/x -)"
expect "gated path with one"             "user=[alice] 200"          "$(req part.localhost /private/x alice)"
expect "panel: root is sudo"             '"sudo":true'               "$(req panel.localhost /api/me root)"
expect "panel: alice is not"             " 403"                      "$(req panel.localhost /api/users alice)"
expect "panel never serves the feed"     " 404"                      "$(req panel.localhost /caddy/v1/state root)"
expect "panel page loads"                " 200"                      "$(req panel.localhost /users/ root -o /dev/null)"

"$MTLS" user groups alice dev,ops >/dev/null
sleep 2.5
expect "group change is live"            "ops 200"                   "$(req ops.localhost / alice)"
"$MTLS" cert revoke "$(cat alice.serial)" >/dev/null
sleep 2.5
expect "revocation is live"              " 403"                      "$(req app.localhost / alice)"
expect "revoked cert loses the panel"    " 403"                      "$(req panel.localhost /api/me alice)"
# this Caddyfile leaves HTTP/3 on (Caddy's default): the plugin must say to turn it off
grep -q "serves HTTP/3" caddy.log || fail "no HTTP/3 warning in the Caddy log"
echo "ok   HTTP/3 warning logged"
echo "all e2e checks passed"
