#!/bin/sh
set -eu

# Run from project root (parent directory of scripts/)
SCRIPT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
PROJECT_ROOT=$(CDPATH= cd -- "$SCRIPT_DIR/.." && pwd)
cd -- "$PROJECT_ROOT"

MAIN_DIR="android/app/src/main"
MANIFEST_DST="$MAIN_DIR/AndroidManifest.xml"
NETSEC_DST="$MAIN_DIR/res/xml/network_security_config.xml"
CERT_NET_DST="$MAIN_DIR/res/raw/certum_trusted_network_ca.pem"
CERT_ROOT_DST="$MAIN_DIR/res/raw/certum_trusted_root_ca.pem"
AUDIO_DIR_DST="$MAIN_DIR/java/com/oriontv/audiovolume"
AUDIO_MODULE_DST="$AUDIO_DIR_DST/AudioVolumeModule.kt"
AUDIO_PACKAGE_DST="$AUDIO_DIR_DST/AudioVolumePackage.kt"
AGC_CTRL_DST="$AUDIO_DIR_DST/AgcController.kt"
PROGUARD_DST="android/app/proguard-rules.pro"
MAIN_APP="android/app/src/main/java/com/oriontv/MainApplication.kt"
BUILD_GRADLE="android/app/build.gradle"
APP_JSON="app.json"

fail() {
  printf 'ERROR: %s\n' "$1" >&2
  exit 1
}

copy_file() {
  src=$1
  dst=$2
  [ -f "$src" ] || fail "missing source file: $src"
  cp -- "$src" "$dst"
}

# 1. Create target directories
mkdir -p -- "$MAIN_DIR/res/xml" "$MAIN_DIR/res/raw" "$AUDIO_DIR_DST"

# 2. Copy overlay files using explicit paths (no globs as destination)
copy_file "xml/AndroidManifest.xml" "$MANIFEST_DST"
copy_file "xml/res/xml/network_security_config.xml" "$NETSEC_DST"
copy_file "xml/res/raw/certum_trusted_network_ca.pem" "$CERT_NET_DST"
copy_file "xml/res/raw/certum_trusted_root_ca.pem" "$CERT_ROOT_DST"
copy_file "xml/java/com/oriontv/audiovolume/AudioVolumeModule.kt" "$AUDIO_MODULE_DST"
copy_file "xml/java/com/oriontv/audiovolume/AudioVolumePackage.kt" "$AUDIO_PACKAGE_DST"
copy_file "xml/java/com/oriontv/audiovolume/AgcController.kt" "$AGC_CTRL_DST"
copy_file "xml/proguard-rules.pro" "$PROGUARD_DST"

# 3. Idempotently patch MainApplication.kt to register AudioVolumePackage
[ -f "$MAIN_APP" ] || fail "missing file: $MAIN_APP"

if grep -Fq "AudioVolumePackage" "$MAIN_APP"; then
  patch_status="MainApplication.kt(skip)"
else
  IMPORT_ANCHOR="import expo.modules.ReactNativeHostWrapper"
  PACKAGES_ANCHOR_RAW="return PackageList(this).packages"
  PACKAGES_ANCHOR_VAL="val packages = PackageList(this).packages"

  grep -Fxq "$IMPORT_ANCHOR" "$MAIN_APP" \
    || fail "anchor not found in $MAIN_APP: $IMPORT_ANCHOR"
  grep -Eq "^[[:space:]]*(return|val packages =) PackageList\(this\)\.packages[[:space:]]*$" "$MAIN_APP" \
    || fail "anchor not found in $MAIN_APP: $PACKAGES_ANCHOR_RAW or $PACKAGES_ANCHOR_VAL"

  tmp_file=$(mktemp "${TMPDIR:-/tmp}/mainapp.XXXXXX")
  trap 'rm -f -- "$tmp_file"' EXIT HUP INT TERM

  awk '
    {
      if (!import_done && $0 == "import expo.modules.ReactNativeHostWrapper") {
        print $0
        print "import com.oriontv.audiovolume.AudioVolumePackage"
        import_done = 1
        next
      }
      if (!pkg_done && $0 ~ /^[[:space:]]*return PackageList\(this\)\.packages[[:space:]]*$/) {
        match($0, /^[[:space:]]*/)
        indent = substr($0, RSTART, RLENGTH)
        print indent "val packages = PackageList(this).packages"
        print indent "packages.add(AudioVolumePackage())"
        print indent "return packages"
        pkg_done = 1
        next
      }
      if (!pkg_done && $0 ~ /^[[:space:]]*val packages = PackageList\(this\)\.packages[[:space:]]*$/) {
        match($0, /^[[:space:]]*/)
        indent = substr($0, RSTART, RLENGTH)
        print $0
        print indent "packages.add(AudioVolumePackage())"
        pkg_done = 1
        next
      }
      print $0
    }
    END {
      if (!import_done) {
        print "ERROR: failed to insert import anchor" > "/dev/stderr"
        exit 1
      }
      if (!pkg_done) {
        print "ERROR: failed to insert packages.add anchor" > "/dev/stderr"
        exit 1
      }
    }
  ' "$MAIN_APP" > "$tmp_file"

  cat "$tmp_file" > "$MAIN_APP"
  rm -f -- "$tmp_file"
  trap - EXIT HUP INT TERM
  patch_status="MainApplication.kt(patched)"
fi

# 4. Idempotently patch hermesCommand placeholder in build.gradle for aarch64
[ -f "$BUILD_GRADLE" ] || fail "missing file: $BUILD_GRADLE"

if grep -Fq "%OS-BIN%" "$BUILD_GRADLE"; then
  tmp_gradle=$(mktemp "${TMPDIR:-/tmp}/buildgradle.XXXXXX")
  trap 'rm -f -- "$tmp_gradle"' EXIT HUP INT TERM
  sed 's/%OS-BIN%/linux64-bin/g' "$BUILD_GRADLE" > "$tmp_gradle"
  cat "$tmp_gradle" > "$BUILD_GRADLE"
  rm -f -- "$tmp_gradle"
  trap - EXIT HUP INT TERM
  hermes_status="hermesCommand(patched)"
else
  hermes_status="hermesCommand(skip)"
fi

# 5. Verify landed files and configuration consistency
for target in \
  "$MANIFEST_DST" \
  "$NETSEC_DST" \
  "$CERT_NET_DST" \
  "$CERT_ROOT_DST" \
  "$AUDIO_MODULE_DST" \
  "$AUDIO_PACKAGE_DST" \
  "$AGC_CTRL_DST" \
  "$PROGUARD_DST"
do
  test -f "$target" || fail "verification failed, missing landed file: $target"
done

grep -q "networkSecurityConfig" "$MANIFEST_DST" \
  || fail "verification failed: networkSecurityConfig missing in $MANIFEST_DST"

grep -q "AudioVolumePackage" "$MAIN_APP" \
  || fail "verification failed: AudioVolumePackage missing in $MAIN_APP"

grep -Fq "import com.oriontv.audiovolume.AudioVolumePackage" "$MAIN_APP" \
  || fail "verification failed: AudioVolumePackage import missing in $MAIN_APP"

grep -Fq "packages.add(AudioVolumePackage())" "$MAIN_APP" \
  || fail "verification failed: packages.add(AudioVolumePackage()) missing in $MAIN_APP"

if grep -Fq "%OS-BIN%" "$BUILD_GRADLE"; then
  fail "verification failed: %OS-BIN% still present in $BUILD_GRADLE"
fi

grep -Fq "sdks/hermesc/linux64-bin/hermesc" "$BUILD_GRADLE" \
  || fail "verification failed: sdks/hermesc/linux64-bin/hermesc missing in $BUILD_GRADLE"

[ -f "$APP_JSON" ] || fail "missing file: $APP_JSON"

gradle_vc_matches=$(sed -n 's/^[[:space:]]*versionCode[[:space:]][[:space:]]*\([0-9][0-9]*\)[[:space:]]*$/\1/p' "$BUILD_GRADLE")
app_vc_matches=$(sed -n 's/.*"versionCode"[[:space:]]*:[[:space:]]*\([0-9][0-9]*\).*/\1/p' "$APP_JSON")

gradle_vc_count=$(printf '%s\n' "$gradle_vc_matches" | grep -c '^[0-9][0-9]*$' || true)
app_vc_count=$(printf '%s\n' "$app_vc_matches" | grep -c '^[0-9][0-9]*$' || true)

[ "$gradle_vc_count" -eq 1 ] || fail "expected 1 numeric versionCode in $BUILD_GRADLE, found $gradle_vc_count ($gradle_vc_matches)"
[ "$app_vc_count" -eq 1 ] || fail "expected 1 numeric expo.android.versionCode in $APP_JSON, found $app_vc_count ($app_vc_matches)"

gradle_vc=$gradle_vc_matches
app_vc=$app_vc_matches

if [ "$gradle_vc" != "$app_vc" ]; then
  fail "versionCode mismatch: $BUILD_GRADLE=$gradle_vc, $APP_JSON=$app_vc"
fi

echo "copy-config OK: AndroidManifest.xml, network_security_config.xml, certum_trusted_network_ca.pem, certum_trusted_root_ca.pem, AudioVolumeModule.kt, AudioVolumePackage.kt, AgcController.kt, proguard-rules.pro, $patch_status, $hermes_status, versionCode=$gradle_vc"
