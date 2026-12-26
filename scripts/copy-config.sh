#!/bin/sh
set -eu

# Run from project root (parent directory of scripts/, or COPY_CONFIG_ROOT for isolated tests)
SCRIPT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
PROJECT_ROOT=${COPY_CONFIG_ROOT:-$(CDPATH= cd -- "$SCRIPT_DIR/.." && pwd)}
cd -- "$PROJECT_ROOT"

MAIN_DIR="android/app/src/main"
MANIFEST_DST="$MAIN_DIR/AndroidManifest.xml"
NETSEC_DST="$MAIN_DIR/res/xml/network_security_config.xml"
CERT_NET_DST="$MAIN_DIR/res/raw/certum_trusted_network_ca.pem"
CERT_ROOT_DST="$MAIN_DIR/res/raw/certum_trusted_root_ca.pem"
CERT_ISRG_DST="$MAIN_DIR/res/raw/isrg_root_x1.pem"
AUDIO_DIR_DST="$MAIN_DIR/java/com/oriontv/audiovolume"
AUDIO_MODULE_DST="$AUDIO_DIR_DST/AudioVolumeModule.kt"
AUDIO_PACKAGE_DST="$AUDIO_DIR_DST/AudioVolumePackage.kt"
AGC_CTRL_DST="$AUDIO_DIR_DST/AgcController.kt"
NATIVE_PLAYER_DIR_DST="$MAIN_DIR/java/com/oriontv/nativeplayer"
NATIVE_PLAYER_CTRL_DST="$NATIVE_PLAYER_DIR_DST/NativePlayerController.kt"
NATIVE_PLAYER_VIEW_DST="$NATIVE_PLAYER_DIR_DST/NativePlayerView.kt"
NATIVE_PLAYER_VM_DST="$NATIVE_PLAYER_DIR_DST/NativePlayerViewManager.kt"
NATIVE_PLAYER_MODULE_DST="$NATIVE_PLAYER_DIR_DST/NativePlayerModule.kt"
NATIVE_PLAYER_PACKAGE_DST="$NATIVE_PLAYER_DIR_DST/NativePlayerPackage.kt"
NETWORK_DIR_DST="$MAIN_DIR/java/com/oriontv/network"
TRUST_MGR_DST="$NETWORK_DIR_DST/CompositeTrustManager.kt"
PROGUARD_DST="android/app/proguard-rules.pro"
MAIN_APP="android/app/src/main/java/com/oriontv/MainApplication.kt"
BUILD_GRADLE="android/app/build.gradle"
APP_JSON="app.json"
SHARED_COOKIES_DSF="node_modules/expo-av/android/src/main/java/expo/modules/av/player/datasource/SharedCookiesDataSourceFactory.java"

ACTIVE_TMP=""

cleanup_tmp() {
  if [ -n "$ACTIVE_TMP" ] && [ -e "$ACTIVE_TMP" ]; then
    rm -f -- "$ACTIVE_TMP"
  fi
  ACTIVE_TMP=""
}

trap 'cleanup_tmp' EXIT HUP INT TERM

fail() {
  printf 'ERROR: %s\n' "$1" >&2
  exit 1
}

# Reject symlinks on the target path itself or any managed android/ directory component
reject_symlink() {
  target=$1
  [ ! -L "$target" ] || fail "refusing to operate on symlink target: $target"
}

reject_android_dir_symlinks() {
  for dir_path in \
    "android" \
    "android/app" \
    "android/app/src" \
    "$MAIN_DIR" \
    "$MAIN_DIR/res" \
    "$MAIN_DIR/res/xml" \
    "$MAIN_DIR/res/raw" \
    "$MAIN_DIR/java" \
    "$MAIN_DIR/java/com" \
    "$MAIN_DIR/java/com/oriontv" \
    "$AUDIO_DIR_DST" \
    "$NATIVE_PLAYER_DIR_DST" \
    "$NETWORK_DIR_DST"
  do
    reject_symlink "$dir_path"
  done
}

# Strip // and /* ... */ comments from C/Java/Kotlin/Gradle source
strip_code_comments() {
  awk '
    {
      line = $0
      if (in_block) {
        end_idx = index(line, "*/")
        if (end_idx == 0) next
        line = substr(line, end_idx + 2)
        in_block = 0
      }
      while (1) {
        start_idx = index(line, "/*")
        line_idx = index(line, "//")
        if (line_idx > 0 && (start_idx == 0 || line_idx < start_idx)) {
          line = substr(line, 1, line_idx - 1)
          break
        }
        if (start_idx == 0) break
        before = substr(line, 1, start_idx - 1)
        rest = substr(line, start_idx + 2)
        end_idx = index(rest, "*/")
        if (end_idx == 0) {
          line = before
          in_block = 1
          break
        }
        line = before substr(rest, end_idx + 2)
      }
      print line
    }
  ' "$1"
}

# Match ERE against non-comment C/Java/Kotlin/Gradle code lines
has_active_code_match() {
  strip_code_comments "$2" | grep -Eq -- "$1"
}

# Strip <!-- ... --> comments from XML
strip_xml_comments() {
  awk '
    {
      line = $0
      if (in_comment) {
        end_idx = index(line, "-->")
        if (end_idx == 0) next
        line = substr(line, end_idx + 3)
        in_comment = 0
      }
      while ((start_idx = index(line, "<!--")) > 0) {
        before = substr(line, 1, start_idx - 1)
        rest = substr(line, start_idx + 4)
        end_idx = index(rest, "-->")
        if (end_idx == 0) {
          line = before
          in_comment = 1
          break
        }
        line = before substr(rest, end_idx + 3)
      }
      print line
    }
  ' "$1"
}

# Match ERE against non-comment XML lines
has_active_xml_match() {
  strip_xml_comments "$2" | grep -Eq -- "$1"
}

init_sibling_tmp() {
  dst=$1
  dst_dir=$(dirname -- "$dst")
  ACTIVE_TMP=$(mktemp "$dst_dir/.copy-config.XXXXXX")
}

commit_tmp_atomic() {
  dst=$1
  reject_symlink "$dst"
  mv -f -- "$ACTIVE_TMP" "$dst"
  ACTIVE_TMP=""
}

copy_file() {
  src=$1
  dst=$2
  [ -f "$src" ] || fail "missing source file: $src"
  reject_symlink "$dst"
  init_sibling_tmp "$dst"
  cat -- "$src" > "$ACTIVE_TMP"
  chmod 0644 "$ACTIVE_TMP"
  commit_tmp_atomic "$dst"
}

# 1. Validate android directory hierarchy has no symlinks and create target directories
reject_android_dir_symlinks
mkdir -p -- "$MAIN_DIR/res/xml" "$MAIN_DIR/res/raw" "$AUDIO_DIR_DST" "$NATIVE_PLAYER_DIR_DST" "$NETWORK_DIR_DST"
reject_android_dir_symlinks

# 2. Atomically copy overlay files using explicit paths (mktemp + mv)
copy_file "xml/AndroidManifest.xml" "$MANIFEST_DST"
copy_file "xml/res/xml/network_security_config.xml" "$NETSEC_DST"
copy_file "xml/res/raw/certum_trusted_network_ca.pem" "$CERT_NET_DST"
copy_file "xml/res/raw/certum_trusted_root_ca.pem" "$CERT_ROOT_DST"
copy_file "xml/res/raw/isrg_root_x1.pem" "$CERT_ISRG_DST"
copy_file "xml/java/com/oriontv/audiovolume/AudioVolumeModule.kt" "$AUDIO_MODULE_DST"
copy_file "xml/java/com/oriontv/audiovolume/AudioVolumePackage.kt" "$AUDIO_PACKAGE_DST"
copy_file "xml/java/com/oriontv/audiovolume/AgcController.kt" "$AGC_CTRL_DST"
copy_file "xml/java/com/oriontv/nativeplayer/NativePlayerController.kt" "$NATIVE_PLAYER_CTRL_DST"
copy_file "xml/java/com/oriontv/nativeplayer/NativePlayerView.kt" "$NATIVE_PLAYER_VIEW_DST"
copy_file "xml/java/com/oriontv/nativeplayer/NativePlayerViewManager.kt" "$NATIVE_PLAYER_VM_DST"
copy_file "xml/java/com/oriontv/nativeplayer/NativePlayerModule.kt" "$NATIVE_PLAYER_MODULE_DST"
copy_file "xml/java/com/oriontv/nativeplayer/NativePlayerPackage.kt" "$NATIVE_PLAYER_PACKAGE_DST"
copy_file "xml/java/com/oriontv/network/CompositeTrustManager.kt" "$TRUST_MGR_DST"
copy_file "xml/proguard-rules.pro" "$PROGUARD_DST"

# 3. Idempotently patch MainApplication.kt (AudioVolumePackage + CompositeTrustManager OkHttpClientFactory)
#    Repairs partial states where only some imports or hooks landed.
reject_symlink "$MAIN_APP"
[ -f "$MAIN_APP" ] || fail "missing file: $MAIN_APP"

need_av_import=0
need_av_pkg=0
need_np_import=0
need_np_pkg=0
need_ctm_import=0
need_factory_import=0
need_provider_import=0
need_okhttp_import=0
need_ssl_hook=0

has_active_code_match '^[[:space:]]*import[[:space:]]+com\.oriontv\.audiovolume\.AudioVolumePackage[[:space:]]*$' "$MAIN_APP" || need_av_import=1
has_active_code_match 'packages\.add\(AudioVolumePackage\(\)\)' "$MAIN_APP" || need_av_pkg=1
has_active_code_match '^[[:space:]]*import[[:space:]]+com\.oriontv\.nativeplayer\.NativePlayerPackage[[:space:]]*$' "$MAIN_APP" || need_np_import=1
has_active_code_match 'packages\.add\(NativePlayerPackage\(\)\)' "$MAIN_APP" || need_np_pkg=1
has_active_code_match '^[[:space:]]*import[[:space:]]+com\.oriontv\.network\.CompositeTrustManager[[:space:]]*$' "$MAIN_APP" || need_ctm_import=1
has_active_code_match '^[[:space:]]*import[[:space:]]+com\.facebook\.react\.modules\.network\.OkHttpClientFactory[[:space:]]*$' "$MAIN_APP" || need_factory_import=1
has_active_code_match '^[[:space:]]*import[[:space:]]+com\.facebook\.react\.modules\.network\.OkHttpClientProvider[[:space:]]*$' "$MAIN_APP" || need_provider_import=1
has_active_code_match '^[[:space:]]*import[[:space:]]+okhttp3\.OkHttpClient[[:space:]]*$' "$MAIN_APP" || need_okhttp_import=1
has_active_code_match 'OkHttpClientProvider\.setOkHttpClientFactory\(' "$MAIN_APP" || need_ssl_hook=1

if [ "$need_av_import" -eq 0 ] && [ "$need_av_pkg" -eq 0 ] && [ "$need_np_import" -eq 0 ] && \
   [ "$need_np_pkg" -eq 0 ] && [ "$need_ctm_import" -eq 0 ] && \
   [ "$need_factory_import" -eq 0 ] && [ "$need_provider_import" -eq 0 ] && \
   [ "$need_okhttp_import" -eq 0 ] && [ "$need_ssl_hook" -eq 0 ]; then
  patch_status="MainApplication.kt(skip)"
else
  need_any_import=0
  if [ "$need_av_import" -eq 1 ] || [ "$need_np_import" -eq 1 ] || [ "$need_ctm_import" -eq 1 ] || \
     [ "$need_factory_import" -eq 1 ] || [ "$need_provider_import" -eq 1 ] || [ "$need_okhttp_import" -eq 1 ]; then
    need_any_import=1
  fi

  if [ "$need_any_import" -eq 1 ]; then
    has_active_code_match '^[[:space:]]*import[[:space:]]+expo\.modules\.ReactNativeHostWrapper[[:space:]]*$' "$MAIN_APP" \
      || fail "active anchor not found in $MAIN_APP: import expo.modules.ReactNativeHostWrapper"
  fi
  if [ "$need_av_pkg" -eq 1 ] || [ "$need_np_pkg" -eq 1 ]; then
    has_active_code_match '^[[:space:]]*(return|val[[:space:]]+packages[[:space:]]*=)[[:space:]]+PackageList\(this\)\.packages[[:space:]]*$' "$MAIN_APP" \
      || fail "active anchor not found in $MAIN_APP: PackageList(this).packages"
  fi
  if [ "$need_ssl_hook" -eq 1 ]; then
    has_active_code_match '^[[:space:]]*SoLoader\.init\(this,[[:space:]]*false\)[[:space:]]*$' "$MAIN_APP" \
      || fail "active anchor not found in $MAIN_APP: SoLoader.init(this, false)"
  fi

  init_sibling_tmp "$MAIN_APP"
  awk \
    -v need_any_import="$need_any_import" \
    -v need_av_import="$need_av_import" \
    -v need_av_pkg="$need_av_pkg" \
    -v need_np_import="$need_np_import" \
    -v need_np_pkg="$need_np_pkg" \
    -v need_ctm_import="$need_ctm_import" \
    -v need_factory_import="$need_factory_import" \
    -v need_provider_import="$need_provider_import" \
    -v need_okhttp_import="$need_okhttp_import" \
    -v need_ssl_hook="$need_ssl_hook" '
    function strip_comments(raw,    line, s, e, before, rest) {
      line = raw
      if (in_block) {
        e = index(line, "*/")
        if (e == 0) return ""
        line = substr(line, e + 2)
        in_block = 0
      }
      while (1) {
        s = index(line, "/*")
        lc = index(line, "//")
        if (lc > 0 && (s == 0 || lc < s)) {
          line = substr(line, 1, lc - 1)
          break
        }
        if (s == 0) break
        before = substr(line, 1, s - 1)
        rest = substr(line, s + 2)
        e = index(rest, "*/")
        if (e == 0) {
          line = before
          in_block = 1
          break
        }
        line = before substr(rest, e + 2)
      }
      return line
    }
    {
      code = strip_comments($0)

      if (need_any_import && !import_done && code ~ /^[[:space:]]*import[[:space:]]+expo\.modules\.ReactNativeHostWrapper[[:space:]]*$/) {
        print $0
        if (need_av_import) print "import com.oriontv.audiovolume.AudioVolumePackage"
        if (need_np_import) print "import com.oriontv.nativeplayer.NativePlayerPackage"
        if (need_ctm_import) print "import com.oriontv.network.CompositeTrustManager"
        if (need_factory_import) print "import com.facebook.react.modules.network.OkHttpClientFactory"
        if (need_provider_import) print "import com.facebook.react.modules.network.OkHttpClientProvider"
        if (need_okhttp_import) print "import okhttp3.OkHttpClient"
        import_done = 1
        next
      }

      if ((need_av_pkg || need_np_pkg) && !pkg_done && code ~ /^[[:space:]]*return[[:space:]]+PackageList\(this\)\.packages[[:space:]]*$/) {
        match($0, /^[[:space:]]*/)
        indent = substr($0, RSTART, RLENGTH)
        print indent "val packages = PackageList(this).packages"
        if (need_av_pkg) print indent "packages.add(AudioVolumePackage())"
        if (need_np_pkg) print indent "packages.add(NativePlayerPackage())"
        print indent "return packages"
        pkg_done = 1
        next
      }

      if ((need_av_pkg || need_np_pkg) && !pkg_done && code ~ /^[[:space:]]*val[[:space:]]+packages[[:space:]]*=[[:space:]]*PackageList\(this\)\.packages[[:space:]]*$/) {
        match($0, /^[[:space:]]*/)
        indent = substr($0, RSTART, RLENGTH)
        print $0
        if (need_av_pkg) print indent "packages.add(AudioVolumePackage())"
        if (need_np_pkg) print indent "packages.add(NativePlayerPackage())"
        pkg_done = 1
        next
      }

      if (need_ssl_hook && !ssl_done && code ~ /^[[:space:]]*SoLoader\.init\(this,[[:space:]]*false\)[[:space:]]*$/) {
        match($0, /^[[:space:]]*/)
        indent = substr($0, RSTART, RLENGTH)
        print $0
        print indent "val compositeTrustManager = CompositeTrustManager.getOrCreate(applicationContext)"
        print indent "val compositeSslSocketFactory = CompositeTrustManager.createSslSocketFactory(compositeTrustManager)"
        print indent "OkHttpClientProvider.setOkHttpClientFactory(object : OkHttpClientFactory {"
        print indent "  override fun createNewNetworkModuleClient(): OkHttpClient {"
        print indent "    return OkHttpClientProvider.createClientBuilder(applicationContext)"
        print indent "      .sslSocketFactory(compositeSslSocketFactory, compositeTrustManager)"
        print indent "      .build()"
        print indent "  }"
        print indent "})"
        ssl_done = 1
        next
      }

      print $0
    }
    END {
      if (need_any_import && !import_done) {
        print "ERROR: failed to insert imports at active anchor" > "/dev/stderr"
        exit 1
      }
      if ((need_av_pkg || need_np_pkg) && !pkg_done) {
        print "ERROR: failed to insert packages.add anchor" > "/dev/stderr"
        exit 1
      }
      if (need_ssl_hook && !ssl_done) {
        print "ERROR: failed to insert OkHttpClientProvider.setOkHttpClientFactory anchor" > "/dev/stderr"
        exit 1
      }
    }
  ' "$MAIN_APP" > "$ACTIVE_TMP"

  chmod 0644 "$ACTIVE_TMP"
  commit_tmp_atomic "$MAIN_APP"
  patch_status="MainApplication.kt(patched)"
fi

# 4. Idempotently patch expo-av SharedCookiesDataSourceFactory.java to use CompositeTrustManager
reject_symlink "$SHARED_COOKIES_DSF"
[ -f "$SHARED_COOKIES_DSF" ] || fail "missing file: $SHARED_COOKIES_DSF"

if has_active_code_match 'com\.oriontv\.network\.CompositeTrustManager' "$SHARED_COOKIES_DSF" && \
   has_active_code_match 'builder\.sslSocketFactory\(compositeFactory,[[:space:]]*compositeTrustManager\);' "$SHARED_COOKIES_DSF"; then
  expo_av_status="SharedCookiesDataSourceFactory.java(skip)"
else
  has_active_code_match '^[[:space:]]*OkHttpClient[[:space:]]+client[[:space:]]*=[[:space:]]*builder\.build\(\);[[:space:]]*$' "$SHARED_COOKIES_DSF" \
    || fail "active anchor not found in $SHARED_COOKIES_DSF: OkHttpClient client = builder.build();"

  init_sibling_tmp "$SHARED_COOKIES_DSF"
  awk '
    function strip_comments(raw,    line, s, e, before, rest) {
      line = raw
      if (in_block) {
        e = index(line, "*/")
        if (e == 0) return ""
        line = substr(line, e + 2)
        in_block = 0
      }
      while (1) {
        s = index(line, "/*")
        lc = index(line, "//")
        if (lc > 0 && (s == 0 || lc < s)) {
          line = substr(line, 1, lc - 1)
          break
        }
        if (s == 0) break
        before = substr(line, 1, s - 1)
        rest = substr(line, s + 2)
        e = index(rest, "*/")
        if (e == 0) {
          line = before
          in_block = 1
          break
        }
        line = before substr(rest, e + 2)
      }
      return line
    }
    {
      code = strip_comments($0)
      if (!patched && code ~ /^[[:space:]]*OkHttpClient[[:space:]]+client[[:space:]]*=[[:space:]]*builder\.build\(\);[[:space:]]*$/) {
        match($0, /^[[:space:]]*/)
        indent = substr($0, RSTART, RLENGTH)
        print indent "if (reactApplicationContext != null) {"
        print indent "  try {"
        print indent "    Class<?> tmClass = Class.forName(\"com.oriontv.network.CompositeTrustManager\");"
        print indent "    javax.net.ssl.X509TrustManager compositeTrustManager = (javax.net.ssl.X509TrustManager) tmClass.getMethod(\"getOrCreate\", Context.class).invoke(null, reactApplicationContext);"
        print indent "    javax.net.ssl.SSLSocketFactory compositeFactory = (javax.net.ssl.SSLSocketFactory) tmClass.getMethod(\"createSslSocketFactory\", javax.net.ssl.X509TrustManager.class).invoke(null, compositeTrustManager);"
        print indent "    if (compositeFactory != null && compositeTrustManager != null) {"
        print indent "      builder.sslSocketFactory(compositeFactory, compositeTrustManager);"
        print indent "    }"
        print indent "  } catch (Throwable t) {"
        print indent "    android.util.Log.w(\"SharedCookiesDSF\", \"Failed to apply CompositeTrustManager\", t);"
        print indent "  }"
        print indent "}"
        print $0
        patched = 1
        next
      }
      print $0
    }
    END {
      if (!patched) {
        print "ERROR: failed to patch SharedCookiesDataSourceFactory.java at active anchor" > "/dev/stderr"
        exit 1
      }
    }
  ' "$SHARED_COOKIES_DSF" > "$ACTIVE_TMP"

  chmod 0644 "$ACTIVE_TMP"
  commit_tmp_atomic "$SHARED_COOKIES_DSF"
  expo_av_status="SharedCookiesDataSourceFactory.java(patched)"
fi

# 5. Idempotently patch hermesCommand placeholder in build.gradle for aarch64 (non-comment lines only)
#    and ensure Media3 ExoPlayer dependencies are present.
reject_symlink "$BUILD_GRADLE"
[ -f "$BUILD_GRADLE" ] || fail "missing file: $BUILD_GRADLE"

MEDIA3_VERSION="1.4.1"
need_media3_core=0
need_media3_hls=0
has_active_code_match "implementation\\([\"']androidx\\.media3:media3-exoplayer:${MEDIA3_VERSION}[\"']\\)" "$BUILD_GRADLE" || need_media3_core=1
has_active_code_match "implementation\\([\"']androidx\\.media3:media3-exoplayer-hls:${MEDIA3_VERSION}[\"']\\)" "$BUILD_GRADLE" || need_media3_hls=1

if [ "$need_media3_core" -eq 0 ] && [ "$need_media3_hls" -eq 0 ]; then
  media3_status="media3(skip)"
else
  has_active_code_match '^[[:space:]]*implementation\("com\.facebook\.react:react-android"\)[[:space:]]*$' "$BUILD_GRADLE" \
    || fail "active anchor not found in $BUILD_GRADLE: implementation(\"com.facebook.react:react-android\")"

  init_sibling_tmp "$BUILD_GRADLE"
  awk \
    -v media3_version="$MEDIA3_VERSION" \
    -v need_core="$need_media3_core" \
    -v need_hls="$need_media3_hls" '
    function strip_comments(raw,    line, s, e, before, rest) {
      line = raw
      if (in_block) {
        e = index(line, "*/")
        if (e == 0) return ""
        line = substr(line, e + 2)
        in_block = 0
      }
      while (1) {
        s = index(line, "/*")
        lc = index(line, "//")
        if (lc > 0 && (s == 0 || lc < s)) {
          line = substr(line, 1, lc - 1)
          break
        }
        if (s == 0) break
        before = substr(line, 1, s - 1)
        rest = substr(line, s + 2)
        e = index(rest, "*/")
        if (e == 0) {
          line = before
          in_block = 1
          break
        }
        line = before substr(rest, e + 2)
      }
      return line
    }
    {
      print $0
      code = strip_comments($0)
      if (!inserted && code ~ /^[[:space:]]*implementation\("com\.facebook\.react:react-android"\)[[:space:]]*$/) {
        match($0, /^[[:space:]]*/)
        indent = substr($0, RSTART, RLENGTH)
        if (need_core) print indent "implementation(\"androidx.media3:media3-exoplayer:" media3_version "\")"
        if (need_hls) print indent "implementation(\"androidx.media3:media3-exoplayer-hls:" media3_version "\")"
        inserted = 1
      }
    }
    END {
      if (!inserted) {
        print "ERROR: failed to insert Media3 dependencies at active anchor" > "/dev/stderr"
        exit 1
      }
    }
  ' "$BUILD_GRADLE" > "$ACTIVE_TMP"
  chmod 0644 "$ACTIVE_TMP"
  commit_tmp_atomic "$BUILD_GRADLE"
  media3_status="media3(patched)"
fi

if has_active_code_match '%OS-BIN%' "$BUILD_GRADLE"; then
  init_sibling_tmp "$BUILD_GRADLE"
  awk '
    {
      raw = $0
      line = raw
      if (in_block) {
        e = index(line, "*/")
        if (e == 0) {
          print raw
          next
        }
        prefix = substr(raw, 1, e + 1)
        rest = substr(raw, e + 2)
        in_block = 0
        # Handle active portion after closing */
        comment_pos = index(rest, "//")
        if (comment_pos > 0) {
          code_part = substr(rest, 1, comment_pos - 1)
          tail_part = substr(rest, comment_pos)
          gsub(/%OS-BIN%/, "linux64-bin", code_part)
          print prefix code_part tail_part
        } else {
          gsub(/%OS-BIN%/, "linux64-bin", rest)
          print prefix rest
        }
        next
      }
      # Preserve full-line // comments and /* block comments
      if (raw ~ /^[[:space:]]*\/\//) {
        print raw
        next
      }
      if (index(raw, "/*") > 0 && index(raw, "*/") == 0) {
        in_block = 1
        s = index(raw, "/*")
        code_part = substr(raw, 1, s - 1)
        tail_part = substr(raw, s)
        gsub(/%OS-BIN%/, "linux64-bin", code_part)
        print code_part tail_part
        next
      }
      comment_pos = index(raw, "//")
      if (comment_pos > 0) {
        code_part = substr(raw, 1, comment_pos - 1)
        tail_part = substr(raw, comment_pos)
        gsub(/%OS-BIN%/, "linux64-bin", code_part)
        print code_part tail_part
      } else {
        gsub(/%OS-BIN%/, "linux64-bin", raw)
        print raw
      }
    }
  ' "$BUILD_GRADLE" > "$ACTIVE_TMP"
  chmod 0644 "$ACTIVE_TMP"
  commit_tmp_atomic "$BUILD_GRADLE"
  hermes_status="hermesCommand(patched)"
else
  hermes_status="hermesCommand(skip)"
fi

# 6. Verify landed files and active (non-comment) configuration consistency
for target in \
  "$MANIFEST_DST" \
  "$NETSEC_DST" \
  "$CERT_NET_DST" \
  "$CERT_ROOT_DST" \
  "$CERT_ISRG_DST" \
  "$AUDIO_MODULE_DST" \
  "$AUDIO_PACKAGE_DST" \
  "$AGC_CTRL_DST" \
  "$NATIVE_PLAYER_CTRL_DST" \
  "$NATIVE_PLAYER_VIEW_DST" \
  "$NATIVE_PLAYER_VM_DST" \
  "$NATIVE_PLAYER_MODULE_DST" \
  "$NATIVE_PLAYER_PACKAGE_DST" \
  "$TRUST_MGR_DST" \
  "$PROGUARD_DST"
do
  reject_symlink "$target"
  test -f "$target" || fail "verification failed, missing landed file: $target"
done

has_active_xml_match 'networkSecurityConfig' "$MANIFEST_DST" \
  || fail "verification failed: active networkSecurityConfig missing in $MANIFEST_DST"

has_active_xml_match '@raw/certum_trusted_network_ca' "$NETSEC_DST" \
  || fail "verification failed: active @raw/certum_trusted_network_ca missing in $NETSEC_DST"
has_active_xml_match '@raw/certum_trusted_root_ca' "$NETSEC_DST" \
  || fail "verification failed: active @raw/certum_trusted_root_ca missing in $NETSEC_DST"
has_active_xml_match '@raw/isrg_root_x1' "$NETSEC_DST" \
  || fail "verification failed: active @raw/isrg_root_x1 missing in $NETSEC_DST"

has_active_code_match '^[[:space:]]*import[[:space:]]+com\.oriontv\.audiovolume\.AudioVolumePackage[[:space:]]*$' "$MAIN_APP" \
  || fail "verification failed: active AudioVolumePackage import missing in $MAIN_APP"
has_active_code_match 'packages\.add\(AudioVolumePackage\(\)\)' "$MAIN_APP" \
  || fail "verification failed: active packages.add(AudioVolumePackage()) missing in $MAIN_APP"
has_active_code_match '^[[:space:]]*import[[:space:]]+com\.oriontv\.nativeplayer\.NativePlayerPackage[[:space:]]*$' "$MAIN_APP" \
  || fail "verification failed: active NativePlayerPackage import missing in $MAIN_APP"
has_active_code_match 'packages\.add\(NativePlayerPackage\(\)\)' "$MAIN_APP" \
  || fail "verification failed: active packages.add(NativePlayerPackage()) missing in $MAIN_APP"
has_active_code_match '^[[:space:]]*import[[:space:]]+com\.oriontv\.network\.CompositeTrustManager[[:space:]]*$' "$MAIN_APP" \
  || fail "verification failed: active CompositeTrustManager import missing in $MAIN_APP"
has_active_code_match 'OkHttpClientProvider\.setOkHttpClientFactory\(' "$MAIN_APP" \
  || fail "verification failed: active OkHttpClientProvider.setOkHttpClientFactory missing in $MAIN_APP"

has_active_code_match "implementation\\([\"']androidx\\.media3:media3-exoplayer:${MEDIA3_VERSION}[\"']\\)" "$BUILD_GRADLE" \
  || fail "verification failed: active media3-exoplayer:${MEDIA3_VERSION} missing in $BUILD_GRADLE"
has_active_code_match "implementation\\([\"']androidx\\.media3:media3-exoplayer-hls:${MEDIA3_VERSION}[\"']\\)" "$BUILD_GRADLE" \
  || fail "verification failed: active media3-exoplayer-hls:${MEDIA3_VERSION} missing in $BUILD_GRADLE"

has_active_code_match 'com\.oriontv\.network\.CompositeTrustManager' "$SHARED_COOKIES_DSF" \
  || fail "verification failed: active CompositeTrustManager hook missing in $SHARED_COOKIES_DSF"
has_active_code_match 'builder\.sslSocketFactory\(compositeFactory,[[:space:]]*compositeTrustManager\);' "$SHARED_COOKIES_DSF" \
  || fail "verification failed: active builder.sslSocketFactory missing in $SHARED_COOKIES_DSF"

if has_active_code_match '%OS-BIN%' "$BUILD_GRADLE"; then
  fail "verification failed: active %OS-BIN% still present in $BUILD_GRADLE"
fi

has_active_code_match 'sdks/hermesc/linux64-bin/hermesc' "$BUILD_GRADLE" \
  || fail "verification failed: active sdks/hermesc/linux64-bin/hermesc missing in $BUILD_GRADLE"

[ -f "$APP_JSON" ] || fail "missing file: $APP_JSON"

gradle_vc_matches=$(awk '
  {
    line = $0
    if (in_block) {
      e = index(line, "*/")
      if (e == 0) next
      line = substr(line, e + 2)
      in_block = 0
    }
    while ((s = index(line, "/*")) > 0) {
      before = substr(line, 1, s - 1)
      rest = substr(line, s + 2)
      e = index(rest, "*/")
      if (e == 0) {
        line = before
        in_block = 1
        break
      }
      line = before substr(rest, e + 2)
    }
    sub(/\/\/.*/, "", line)
    if (line ~ /^[[:space:]]*versionCode[[:space:]]+[0-9]+[[:space:]]*$/) {
      sub(/^[[:space:]]*versionCode[[:space:]]+/, "", line)
      sub(/[[:space:]]*$/, "", line)
      print line
    }
  }
' "$BUILD_GRADLE")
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

echo "copy-config OK: AndroidManifest.xml, network_security_config.xml, certum_trusted_network_ca.pem, certum_trusted_root_ca.pem, isrg_root_x1.pem, AudioVolumeModule.kt, AudioVolumePackage.kt, AgcController.kt, NativePlayerController.kt, NativePlayerView.kt, NativePlayerViewManager.kt, NativePlayerModule.kt, NativePlayerPackage.kt, CompositeTrustManager.kt, proguard-rules.pro, $patch_status, $expo_av_status, $media3_status, $hermes_status, versionCode=$gradle_vc"
