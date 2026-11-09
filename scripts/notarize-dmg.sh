#!/bin/sh
# Notarizes and staples the DMG(s) electron-builder left in release/. The .app
# inside is already notarized and stapled by electron-builder itself; this
# covers the disk image too, so Gatekeeper accepts it offline on first open.
#
# Needs a notarytool keychain profile, created once with:
#   xcrun notarytool store-credentials opthelper-notary --apple-id <apple id> --team-id 8HZ47NK2Y6
set -e
PROFILE="${APPLE_KEYCHAIN_PROFILE:-opthelper-notary}"
for dmg in release/*.dmg; do
  echo "Notarizing $dmg"
  xcrun notarytool submit "$dmg" --keychain-profile "$PROFILE" --wait
  xcrun stapler staple "$dmg"
  xcrun stapler validate "$dmg"
  spctl -a -vvv -t open --context context:primary-signature "$dmg"
done
