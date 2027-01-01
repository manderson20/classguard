#!/bin/bash
# Builds ClassGuard for Windows and Linux, on any computer with Go.
#   ./build.sh [folder]            default: dist
# RELEASE_KEY: the public key for updates. Default: release-key.pub, if there.
# VERSION: another version number, to test updates.
# The same source and Go version always give the same files, byte for byte.
set -euo pipefail
cd "$(dirname "$0")"
out=${1:-dist}
mkdir -p "$out"
key=${RELEASE_KEY-$(cat release-key.pub 2>/dev/null || true)}
base=github.com/manderson20/classguard/pc-app/internal
flags="-s -w -buildid= -X $base.ReleaseKey=$key"
[ -z "${VERSION:-}" ] || flags="$flags -X $base.Version=$VERSION"
export CGO_ENABLED=0 GOFLAGS='-trimpath -buildvcs=false -mod=readonly' GOARCH=amd64 GOAMD64=v1
GOOS=windows go build -ldflags "$flags -H windowsgui" -o "$out/classguard.exe" . &
GOOS=linux go build -ldflags "$flags" -o "$out/classguard" . &
wait %1; wait %2
