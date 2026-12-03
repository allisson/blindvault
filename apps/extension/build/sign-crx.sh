#!/bin/sh
# Signs a release's Chrome package into a CRX for the Chrome Web Store's verified uploads (D330), on
# the maintainer's machine: the key never reaches CI, as the APK's (D270). Downloads the ZIP and the
# asset manifest the release workflow attached, checks their attestations against the tag, checks
# every file of the package against the manifest, packs the files with Chrome under the key, and
# checks that the CRX holds the pinned public key and the same files. The CRX is written to the
# current directory and uploaded by hand in the store's Package tab (docs/store-listing.md §8); the
# work directory is removed on any exit. The key goes to Chrome as a PEM file: keep that file on
# encrypted media, mounted only to sign (D333).
#
#   apps/extension/build/sign-crx.sh <tag> <private key PEM>
#
# Needs gh, openssl, python3 and Chrome (CHROME, default the macOS application). The public key the
# store holds is pinned in apps/extension/build/crx-public-key.pem.
set -eu

if [ $# -ne 2 ]; then
  echo "usage: $0 <tag> <private key PEM>" >&2
  exit 2
fi
tag=$1
key=$2
version=${tag#v}
repo=allisson/blindvault
here=$(cd "$(dirname "$0")" && pwd)
pinned="$here/crx-public-key.pem"
chrome=${CHROME:-/Applications/Google Chrome.app/Contents/MacOS/Google Chrome}

# A pre-release goes to no store (extension.md §2).
case $version in
  *-*) echo "$tag is a pre-release, which goes to no store" >&2; exit 1 ;;
esac
if [ ! -f "$pinned" ]; then
  echo "no pinned public key: $pinned" >&2
  exit 1
fi
# The key is the one the store holds.
if ! openssl pkey -in "$key" -pubout | cmp -s - "$pinned"; then
  echo "$key is not the private key of $pinned" >&2
  exit 1
fi

zip="blindvault-chrome-$version.zip"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
gh release download "$tag" -R "$repo" -D "$work" -p "$zip" -p asset-manifest-chrome.txt
for file in "$zip" asset-manifest-chrome.txt; do
  gh attestation verify "$work/$file" -R "$repo" \
    --signer-workflow "$repo/.github/workflows/release.yml" --source-ref "refs/tags/$tag"
done

# The package's files, each the one its manifest lists, and the manifest the attached one.
mkdir "$work/package"
unzip -q "$work/$zip" -d "$work/package"
cmp "$work/package/asset-manifest.txt" "$work/asset-manifest-chrome.txt"
(cd "$work/package" && shasum -a 256 -c --quiet asset-manifest.txt)

# A profile of its own, so a running Chrome does not take the command.
"$chrome" --user-data-dir="$work/profile" --no-first-run \
  --pack-extension="$work/package" --pack-extension-key="$key" > /dev/null 2>&1
crx="$work/blindvault-chrome-$version.crx"
mv "$work/package.crx" "$crx"

# The CRX holds the pinned public key, and its archive the same files.
openssl pkey -pubin -in "$pinned" -outform DER > "$work/public.der"
python3 - "$crx" "$work/public.der" "$work/unpacked.zip" <<'EOF'
import struct, sys
crx = open(sys.argv[1], 'rb').read()
magic, version, size = crx[:4], *struct.unpack('<II', crx[4:12])
if magic != b'Cr24' or version != 3:
    sys.exit('not a CRX3 file')
if open(sys.argv[2], 'rb').read() not in crx[12:12 + size]:
    sys.exit('the CRX does not hold the pinned public key')
open(sys.argv[3], 'wb').write(crx[12 + size:])
EOF
mkdir "$work/check"
unzip -q "$work/unpacked.zip" -d "$work/check"
(cd "$work/check" && shasum -a 256 -c --quiet asset-manifest.txt)
listed=$(cut -d' ' -f3- "$work/check/asset-manifest.txt" | sort)
held=$(cd "$work/check" && find . -type f ! -name asset-manifest.txt | sed 's|^\./||' | sort)
if [ "$listed" != "$held" ]; then
  echo "the CRX's files are not those of asset-manifest.txt" >&2
  exit 1
fi

out="$PWD/blindvault-chrome-$version.crx"
mv "$crx" "$out"
echo "Signed and checked: $out"
echo "sha256 $(shasum -a 256 "$out" | cut -d' ' -f1)"
echo "asset manifest sha256 $(shasum -a 256 "$work/asset-manifest-chrome.txt" | cut -d' ' -f1)"
echo "Upload it in the Chrome Web Store's Package tab (docs/store-listing.md §8)."
