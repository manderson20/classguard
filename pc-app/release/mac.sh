#!/bin/bash
# The key that signs updates of the Windows and Linux app, kept in the Keychain of
# the Mac of whoever makes ClassGuard releases. Needs Xcode or its command line tools.
#   mac.sh key                    makes the key once, and shows its public half
#   mac.sh copy                   copies the private half, to keep in a password manager
#   mac.sh sign <release.json>    shows that file with signatures; also takes an https address
# macOS asks for the login password each time the private half is used.
set -euo pipefail
name='ClassGuard update key'
trust=${CLASSGUARD_KEY_TRUST-}   # a program that may read it without asking, for tests

private() { security find-generic-password -s "$name" -w; }
run() {
  swift - "$@" <<'SWIFT'
import CryptoKit
import Foundation
let seed = Data(base64Encoded: ProcessInfo.processInfo.environment["SEED"] ?? "") ?? Data()
switch CommandLine.arguments.last! {
case "new":
    print(Curve25519.Signing.PrivateKey().rawRepresentation.base64EncodedString())
case "public":
    print(try Curve25519.Signing.PrivateKey(rawRepresentation: seed).publicKey.rawRepresentation.base64EncodedString())
default:
    let key = try Curve25519.Signing.PrivateKey(rawRepresentation: seed)
    let json = Data(ProcessInfo.processInfo.environment["RELEASE"]!.utf8)
    var release = try JSONSerialization.jsonObject(with: json) as! [String: Any]
    let version = release["version"] as! String
    var files = release["files"] as! [String: [String: String]]
    for (platform, file) in files {
        let text = "classguard-pc-app|\(version)|\(platform)|\(file["sha256"]!.lowercased())"
        files[platform]!["signature"] = try key.signature(for: Data(text.utf8)).base64EncodedString()
    }
    release["files"] = files
    let signed = try JSONSerialization.data(withJSONObject: release, options: [.prettyPrinted, .sortedKeys, .withoutEscapingSlashes])
    print(String(decoding: signed, as: UTF8.self))
}
SWIFT
}

case "${1:-}" in
key)
  if security find-generic-password -s "$name" >/dev/null 2>&1; then
    echo 'This Mac already has the key. Nothing was changed.'
  else
    made=$(run new)
    [ ${#made} = 44 ]
    # Through standard input, so the key never shows in the list of programs.
    echo "add-generic-password -a classguard -s \"$name\" -T \"$trust\" -w $made" | security -i
    unset made
    echo 'The key is made, and saved in the Keychain of this Mac.'
  fi
  public=$(SEED=$(private) run public)
  echo 'This is the public half. It is safe to share:'
  echo "$public"
  ;;
copy)
  private | tr -d '\n' | pbcopy
  echo 'The private half is copied. Paste it in your password manager, then copy something else.'
  ;;
sign)
  case "${2:?which release.json}" in
    https://*) release=$(curl -fsSL "$2") ;;
    *) release=$(cat "$2") ;;
  esac
  SEED=$(private) RELEASE=$release run sign
  ;;
*) echo 'use: mac.sh key, mac.sh copy, or mac.sh sign <release.json>' >&2; exit 2 ;;
esac
