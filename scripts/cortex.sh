#!/bin/sh
# Cortex UI — LuCI theme + app installer for OpenWrt 25.12.x (apk).
#
#   sh cortex.sh            interactive menu (default; also when piped via curl)
#   sh cortex.sh install    non-interactive install
#   sh cortex.sh uninstall  non-interactive restore (back to stock LuCI)
#
# Pure POSIX sh / busybox ash. No bash, no dialog, no jq. Downloads the prebuilt
# .apk packages from the GitHub release when they are not next to this script.
# Menu input is read from /dev/tty so it works even when piped (curl | sh),
# where stdin carries the script rather than the keyboard.

REPO="sp4rkiop/luci-cortex-ui"
RAW="https://raw.githubusercontent.com/$REPO/main"
API="https://api.github.com/repos/$REPO"
REL="https://github.com/$REPO/releases"
ISSUES="https://github.com/$REPO/issues/new"
PKGS="luci-theme-cortex luci-app-cortex cortex-common cortex-speedtest cortex-latency cortex-clientid cortex-chanai"

DIR=$(CDPATH= cd -- "$(dirname -- "$0")" 2>/dev/null && pwd) || DIR=.
[ -f "$0" ] || DIR=.          # piped via curl/sh: no real $0
WORK=/tmp/cortex-ui.$$
LOG=/tmp/cortex-ui.log
MANIFEST=$WORK/supported.txt
mkdir -p "$WORK" 2>/dev/null || WORK=/tmp
: > "$LOG" 2>/dev/null || LOG=/tmp/cortex-ui.log

# ---------------------------------------------------------------- logging ----
log()  { printf '%s\n' "$*"; printf '%s\n' "$*" >> "$LOG" 2>/dev/null; }
warn() { printf '%s\n' "$*" >&2; printf '%s\n' "$*" >> "$LOG" 2>/dev/null; }
die()  { warn "cortex: $*"; fail_screen; }

# Read one line from the controlling terminal, so the menu still works when the
# script is piped (curl | sh) and stdin is the script, not the keyboard.
ask() { # ask <varname> [prompt]
	[ -n "$2" ] && printf '%s' "$2"
	if [ -r /dev/tty ]; then
		read -r "$1" < /dev/tty
	else
		read -r "$1"
	fi
}

# A fetcher that works on stock OpenWrt (uclient-fetch) and elsewhere (curl/wget).
# Optional 3rd argument is an HTTP header line (e.g. "Accept: application/octet-stream").
# Output goes to $LOG so a failure shows the real reason. Retries without
# certificate checks in case the router's ca-bundle is stale (the GitHub release
# redirect lands on a CDN host), then falls through to curl/wget if present.
fetch() { # fetch <url> <dest> [header]
	rm -f "$2" 2>/dev/null
	if command -v uclient-fetch >/dev/null 2>&1; then
		if [ -n "$3" ]; then
			uclient-fetch -T 30 --header="$3" -O "$2" "$1" >>"$LOG" 2>&1 && [ -s "$2" ] && return 0
			rm -f "$2" 2>/dev/null
			uclient-fetch -T 30 --header="$3" --no-check-certificate -O "$2" "$1" >>"$LOG" 2>&1 && [ -s "$2" ] && return 0
		else
			uclient-fetch -T 30 -O "$2" "$1" >>"$LOG" 2>&1 && [ -s "$2" ] && return 0
			rm -f "$2" 2>/dev/null
			uclient-fetch -T 30 --no-check-certificate -O "$2" "$1" >>"$LOG" 2>&1 && [ -s "$2" ] && return 0
		fi
		rm -f "$2" 2>/dev/null
	fi
	if command -v curl >/dev/null 2>&1; then
		if [ -n "$3" ]; then
			curl -fsSL -H "$3" -o "$2" "$1" >>"$LOG" 2>&1 && [ -s "$2" ] && return 0
		else
			curl -fsSL -o "$2" "$1" >>"$LOG" 2>&1 && [ -s "$2" ] && return 0
		fi
		rm -f "$2" 2>/dev/null
	fi
	if command -v wget >/dev/null 2>&1; then
		if [ -n "$3" ]; then
			wget -q --header="$3" -O "$2" "$1" >>"$LOG" 2>&1 && [ -s "$2" ] && return 0
		else
			wget -q -O "$2" "$1" >>"$LOG" 2>&1 && [ -s "$2" ] && return 0
		fi
		rm -f "$2" 2>/dev/null
	fi
	return 1
}

# ------------------------------------------------------------- environment ----
need_root() {
	[ "$(id -u)" = 0 ] || die "run as root"
	command -v apk >/dev/null 2>&1 || die "this script needs OpenWrt 25.12+ (apk)"
}

router_release() {
	[ -r /etc/openwrt_release ] || { echo unknown; return; }
	# DISTRIB_RELEASE='25.12.6'
	rel=$(sed -n "s/^DISTRIB_RELEASE=['\"]\{0,1\}\([^'\" ]*\)['\"]\{0,1\}.*/\1/p" /etc/openwrt_release 2>/dev/null | head -n1)
	[ -n "$rel" ] && echo "$rel" || echo unknown
}

# Load the support manifest (supported version globs + release tag + assets).
# Tries the published copy first, falls back to one next to the script so the
# installer also works offline / before the repo is published.
load_manifest() {
	[ -s "$MANIFEST" ] && return 0
	if fetch "$RAW/supported.txt" "$MANIFEST" 2>/dev/null && [ -s "$MANIFEST" ]; then
		return 0
	fi
	for m in "$DIR/supported.txt" "$DIR/../supported.txt"; do
		if [ -f "$m" ]; then
			cp "$m" "$MANIFEST" 2>/dev/null && return 0
		fi
	done
	return 1
}

# Is $1 a supported release? Echoes the matching glob, or nothing.
supported_glob() {
	rel=$1
	load_manifest || return 1
	grep '^supported=' "$MANIFEST" 2>/dev/null | sed 's/^supported=//' |
		while read -r g; do
			[ -n "$g" ] || continue
			case "$rel" in $g) echo "$g"; return 0 ;; esac
		done
	return 1
}

manifest_value() { # manifest_value <key>
	load_manifest || return 1
	sed -n "s/^$1=//p" "$MANIFEST" 2>/dev/null | head -n1
}

manifest_assets() {
	load_manifest || return 1
	sed -n 's/^asset=//p' "$MANIFEST" 2>/dev/null
}

# Echo "<asset name> <API URL>" for package $3 in the release JSON file $1:
# the exact name $2 when the release has it, else the first <pkg>-<version>.apk
# (a fallback release can hold older versions than the manifest names).
asset_api() { # asset_api <release.json> <exact name> <package>
	tr -d ' \t\r\n' < "$1" | awk -v name="$2" -v pkg="$3" '
	{ s = s $0 }
	END {
		n = split(s, c, "\"name\":\"")
		for (i = 2; i <= n; i++) {
			q = index(c[i], "\"")
			f = substr(c[i], 1, q - 1)
			if (f != name && f !~ ("^" pkg "-[0-9].*\\.apk$")) continue
			/* the asset url sits before its name: take the last one there */
			prev = c[i - 1]
			url = ""
			while ((p = index(prev, "\"url\":\"")) > 0) {
				prev = substr(prev, p + 7)
				e = index(prev, "\"")
				if (!e) break
				url = substr(prev, 1, e - 1)
				prev = substr(prev, e)
			}
			if (url !~ /\/releases\/assets\/[0-9]+$/) continue
			if (f == name) { print f " " url; exit }
			if (!first) first = f " " url
		}
		if (first) print first
	}'
}

# --------------------------------------------------------------- download ----
# Ensure the 7 package apks are available locally (next to the script, or
# downloaded from the release). Sets $APKDIR to a dir containing them.
prepare_apks() {
	APKDIR=$WORK/apk
	mkdir -p "$APKDIR" 2>/dev/null || APKDIR=/tmp
	# 1) already next to the script?
	missing=0
	for p in $PKGS; do
		found=
		for f in "$DIR"/"$p"-*.apk; do [ -f "$f" ] && found=$f; done
		[ -n "$found" ] || missing=1
	done
	if [ "$missing" = 0 ]; then
		APKDIR=$DIR
		log "using packages next to the script"
		return 0
	fi
	# 2) download from the release
	tag=$(manifest_value release)
	[ -n "$tag" ] || { warn "no release tag in manifest"; return 1; }
	log "downloading packages from release $tag"
	# Resolve assets via api.github.com: its headers stay under old
	# uclient-fetch's 4 KiB line limit, and Accept: application/octet-stream
	# redirects straight to the release CDN. Falls back to the github.com
	# release URL if the API call or lookup fails.
	api_json=$WORK/release.json
	api_ok=0
	if fetch "$API/releases/tags/$tag" "$api_json" 2>/dev/null && [ -s "$api_json" ]; then
		api_ok=1
	else
		# The manifest can name a release that was never published (its
		# build failed): use the newest real release instead. Its package
		# versions may be older than the manifest's asset names.
		warn "release $tag not found; falling back to the latest release"
		if fetch "$API/releases/latest" "$api_json" 2>/dev/null && [ -s "$api_json" ]; then
			tag=$(sed -n 's/.*"tag_name": *"\([^"]*\)".*/\1/p' "$api_json" | head -n1)
			[ -n "$tag" ] && api_ok=1 && log "using release $tag"
		fi
	fi
	for a in $(manifest_assets); do
		[ -n "$a" ] || continue
		name=$a
		url=
		if [ "$api_ok" = 1 ]; then
			set -- $(asset_api "$api_json" "$a" "${a%%-[0-9]*}")
			name=$1
			url=$2
		fi
		if [ -n "$url" ]; then
			fetch "$url" "$APKDIR/$name" "Accept: application/octet-stream" && continue
			rm -f "$APKDIR/$name" 2>/dev/null
		fi
		fetch "$REL/download/$tag/$a" "$APKDIR/$a" ||
		fetch "$REL/latest/download/$a" "$APKDIR/$a" || {
			warn "download failed: $a"
			last=$(grep . "$LOG" 2>/dev/null | tail -n1)
			[ -n "$last" ] && warn "  $last"
			return 1
		}
	done
	# verify all present
	for p in $PKGS; do
		found=
		for f in "$APKDIR"/"$p"-*.apk; do [ -f "$f" ] && found=$f; done
		[ -n "$found" ] || { warn "missing package after download: $p"; return 1; }
	done
	return 0
}

# ---------------------------------------------------------------- install ----
do_install() {
	need_root
	prepare_apks || die "could not prepare packages"
	set --
	for p in $PKGS; do
		m=
		for f in "$APKDIR"/"$p"-*.apk; do [ -f "$f" ] || continue; m=$f; done
		[ -n "$m" ] || die "missing $p apk"
		set -- "$@" "$m"
	done
	apk add --allow-untrusted "$@" 2>>"$LOG" || die "apk add failed"

	rm -f /tmp/luci-indexcache* 2>/dev/null
	rm -rf /tmp/luci-modulecache/* 2>/dev/null
	/etc/init.d/rpcd reload >/dev/null 2>&1 || true
	log "Cortex installed (LuCI theme: $(uci -q get luci.main.mediaurlbase 2>/dev/null))."
}

do_optionals() {
	need_root
	for p in luci-app-nlbwmon luci-app-statistics; do
		if apk add --simulate "$p" >/dev/null 2>&1; then
			apk add --allow-untrusted "$p" 2>>"$LOG" || warn "optional $p failed"
			log "optional $p installed"
		else
			warn "optional $p unavailable from the configured feeds"
		fi
	done
}

# ---------------------------------------------------------------- restore ----
do_uninstall() {
	need_root
	set --
	for p in $PKGS; do
		apk info -e "$p" >/dev/null 2>&1 && set -- "$@" "$p"
	done
	[ $# -gt 0 ] && apk del "$@" 2>>"$LOG" || true

	rm -f /etc/rc.d/*cortex* 2>/dev/null
	rm -f /etc/config/cortex /etc/config/cortex-chanai /etc/config/cortex-latency /etc/config/cortex-speedtest
	rm -rf /etc/cortex /etc/cortex-clientid
	rm -rf /tmp/cortex /tmp/cortex-clientid /tmp/cortex-latency /tmp/cortex-speedtest
	rm -rf /var/run/cortex-* 2>/dev/null
	rm -f /var/lock/procd_cortex-*.lock 2>/dev/null
	rm -f /tmp/.uci/cortex* 2>/dev/null
	rm -f /tmp/luci-cortex-* 2>/dev/null

	if [ -f /etc/config/firewall ]; then
		fw=0
		for sec in cortex_dns_redirect cortex_dot_block; do
			if uci -q get "firewall.$sec" >/dev/null 2>&1; then
				uci -q delete "firewall.$sec"; fw=1
			fi
		done
		[ "$fw" = 1 ] && { uci commit firewall; /etc/init.d/firewall reload >/dev/null 2>&1 || true; }
	fi

	if [ -f /etc/crontabs/root ] && grep -qE '(/usr/libexec/cortex-health|# cortex-speedtest)' /etc/crontabs/root; then
		tmp=/tmp/cortex-crontab.$$
		grep -vE '(/usr/libexec/cortex-health|# cortex-speedtest)' /etc/crontabs/root > "$tmp" 2>/dev/null || true
		if [ -s "$tmp" ]; then cat "$tmp" > /etc/crontabs/root; else rm -f /etc/crontabs/root; fi
		rm -f "$tmp"
		/etc/init.d/cron restart >/dev/null 2>&1 || true
	fi

	if [ -f /etc/config/uhttpd ] && uci -q get uhttpd.main >/dev/null 2>&1; then
		prefix='/cgi-bin/luci=/usr/share/ucode/luci/uhttpd.uc'
		case " $(uci -q get uhttpd.main.ucode_prefix 2>/dev/null) " in
			*" $prefix "*)
				uci -q del_list uhttpd.main.ucode_prefix="$prefix"
				uci commit uhttpd
				;;
		esac
	fi

	if [ -f /etc/config/luci ] && uci -q get luci.main >/dev/null 2>&1; then
		luci=0
		for k in Cortex CortexDark CortexLight; do
			if uci -q get "luci.themes.$k" >/dev/null 2>&1; then
				uci -q delete "luci.themes.$k"; luci=1
			fi
		done
		case "$(uci -q get luci.main.mediaurlbase 2>/dev/null)" in
			/luci-static/cortex*) uci -q set luci.main.mediaurlbase=/luci-static/bootstrap; luci=1 ;;
		esac
		[ "$luci" = 1 ] && uci commit luci
	fi

	rm -f /tmp/luci-indexcache* 2>/dev/null
	rm -rf /tmp/luci-modulecache/* 2>/dev/null
	/etc/init.d/rpcd reload >/dev/null 2>&1 || true
	/etc/init.d/uhttpd reload >/dev/null 2>&1 || true
	log "Cortex removed; LuCI theme: $(uci -q get luci.main.mediaurlbase 2>/dev/null)."
}

# ---------------------------------------------------------------- repair ----
do_repair() {
	need_root
	log "repair: clearing LuCI caches and reloading services"
	rm -f /tmp/luci-indexcache* 2>/dev/null
	rm -rf /tmp/luci-modulecache/* 2>/dev/null
	/etc/init.d/rpcd restart >/dev/null 2>&1 || true
	/etc/init.d/uhttpd restart >/dev/null 2>&1 || true
	# re-apply the theme if Cortex is installed but not active
	if apk info -e luci-theme-cortex >/dev/null 2>&1; then
		cur=$(uci -q get luci.main.mediaurlbase 2>/dev/null)
		case "$cur" in
			/luci-static/cortex*) ;;
			*) uci -q set luci.main.mediaurlbase=/luci-static/cortex
			   uci -q set luci.themes.Cortex=/luci-static/cortex
			   uci commit luci
			   log "theme re-applied (/luci-static/cortex)" ;;
		esac
		/etc/init.d/rpcd reload >/dev/null 2>&1 || true
	fi
	log "repair complete"
}

# ---------------------------------------------------------------- support ----
support_screen() {
	rel=$(router_release)
	glob=$(supported_glob "$rel")
	echo
	echo "  Router release:  $rel"
	if [ -n "$glob" ]; then
		echo "  Support:         yes (matches $glob)"
	else
		echo "  Support:         NO — this build targets 25.12.x"
		echo "                   Other releases may break as LuCI moves."
	fi
	echo
}

confirm() { # confirm <prompt>
	ask ans "$1 [y/N] "
	case "$ans" in [yY]|[yY][eE][sS]) return 0 ;; *) return 1 ;; esac
}

disclaimer() {
	cat <<'EOF'
  ------------------------------------------------------------------
  Back up your router before continuing. Package and LuCI updates can
  change things. If anything breaks you are responsible; restore from
  your backup, or use Restore afterwards to return to stock LuCI.
  ------------------------------------------------------------------
EOF
	confirm "  Continue?" || { log "aborted"; return 1; }
	return 0
}

# ------------------------------------------------------------------- TUI ----
menu() {
	while :; do
		rel=$(router_release)
		glob=$(supported_glob "$rel")
		clear 2>/dev/null || printf '\033[2J\033[H'
		if [ -n "$glob" ]; then sup="yes ($glob)"; else sup="NO (targets 25.12.x)"; fi
		cat <<EOF

  ==================================================
   Cortex UI  ·  LuCI theme + app
   OpenWrt: $rel     support: $sup
  ==================================================
    1  Install Cortex
    2  Restore   (uninstall -> stock LuCI)
    3  Repair    (re-apply theme, reload services)
    4  Optionals (nlbwmon, statistics)
    5  Re-check support
    0  Exit
  ==================================================
EOF
		ask c '  choice: ' || exit 0
		case "$c" in
			1) disclaimer && do_install; pause ;;
			2) disclaimer && do_uninstall; pause ;;
			3) disclaimer && do_repair; pause ;;
			4) disclaimer && do_optionals; pause ;;
			5) support_screen; pause ;;
			0) log "bye"; exit 0 ;;
			*) log "unknown choice"; pause ;;
		esac
	done
}

pause() {
	printf '\n'
	ask _ '  Press Enter to continue... ' || true
}

fail_screen() {
	echo
	echo "  Something went wrong. The log is below — copy it if you open an issue:"
	echo "  ----------------------------------------------------------------"
	cat "$LOG" 2>/dev/null
	echo "  ----------------------------------------------------------------"
	echo "  Raise an issue: $ISSUES"
	echo
	exit 1
}

# ----------------------------------------------------------------- entry ----
[ $# -gt 0 ] || { menu; exit 0; }
cmd=$1; shift
case "$cmd" in
 install)   do_install ;;
 uninstall) do_uninstall ;;
 optionals) do_optionals ;;
 repair)    do_repair ;;
 support)   support_screen ;;
 -h|--help) echo "usage: sh cortex.sh [install|uninstall|repair|optionals|support]"; exit 0 ;;
 *) die "unknown command: $cmd" ;;
esac