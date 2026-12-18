#!/bin/sh
# Cortex theme + app installer and restore script (OpenWrt 25.12+ / apk).
#
#   sh cortex.sh install [--offline] [--extras]
#   sh cortex.sh uninstall [--purge]
#
# install adds the .apk files shipped next to this script (and deps/*.apk
# when present). --extras also installs the OpenWrt packages that fill
# Insights and the throughput history when the router's feeds have them.
# uninstall removes the Cortex packages and the changes their
# packages and uci-defaults made, returning LuCI to the stock Bootstrap theme.

DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
PKGS="luci-theme-cortex luci-app-cortex cortex-common cortex-speedtest cortex-latency cortex-clientid cortex-chanai"

fail() {
	echo "cortex: $*" >&2
	exit 1
}

need_root() {
	[ "$(id -u)" = 0 ] || fail "run as root"
	command -v apk >/dev/null 2>&1 || fail "this script needs OpenWrt 25.12+ (apk)"
}

cmd_install() {
	offline=0
	extras=0
	for a in "$@"; do
		case "$a" in
			--offline) offline=1 ;;
			--extras) extras=1 ;;
			-h|--help) echo "usage: sh cortex.sh install [--offline] [--extras]"; exit 0 ;;
			*) fail "unknown install option: $a" ;;
		esac
	done
	need_root

	set --
	for p in $PKGS; do
		match=
		for f in "$DIR"/"$p"-*.apk; do
			[ -f "$f" ] || continue
			[ -z "$match" ] || fail "multiple $p apk files next to $0"
			match=$f
		done
		[ -n "$match" ] || fail "missing $p-*.apk next to $0"
		set -- "$@" "$match"
	done
	if [ -d "$DIR/deps" ]; then
		for f in "$DIR"/deps/*.apk; do
			[ -f "$f" ] && set -- "$@" "$f"
		done
	fi

	if [ "$offline" = 1 ]; then
		apk add --allow-untrusted --no-network "$@" || fail "apk add failed"
	else
		apk add --allow-untrusted "$@" || fail "apk add failed"

		# Optional OpenWrt packages, not shipped as Cortex apks. They are
		# best-effort: when the router's feeds lack them, Cortex still
		# installs and the panels that need them stay empty.
		if [ "$extras" = 1 ]; then
			for p in luci-app-nlbwmon luci-app-statistics; do
				if apk add --simulate "$p" >/dev/null 2>&1; then
					apk add --allow-untrusted "$p" ||
						echo "cortex: optional $p failed to install" >&2
				else
					echo "cortex: optional $p is unavailable from the configured feeds" >&2
				fi
			done
		fi
	fi

	rm -f /tmp/luci-indexcache* 2>/dev/null
	rm -rf /tmp/luci-modulecache/* 2>/dev/null
	/etc/init.d/rpcd reload >/dev/null 2>&1 || true

	theme=$(uci -q get luci.main.mediaurlbase)
	echo "Cortex installed (LuCI theme: ${theme:-unknown})."
}

cmd_uninstall() {
	purge=0
	for a in "$@"; do
		case "$a" in
			--purge) purge=1 ;;
			-h|--help) echo "usage: sh cortex.sh uninstall [--purge]"; exit 0 ;;
			*) fail "unknown uninstall option: $a" ;;
		esac
	done
	need_root

	# apk's deinstall scripts stop and disable the packaged services
	set --
	for p in $PKGS; do
		apk info -e "$p" >/dev/null 2>&1 && set -- "$@" "$p"
	done
	if [ $# -gt 0 ]; then
		apk del "$@" || echo "cortex: apk del reported errors" >&2
	fi

	rm -f /etc/rc.d/*cortex* 2>/dev/null
	rm -f /etc/config/cortex /etc/config/cortex-chanai /etc/config/cortex-latency /etc/config/cortex-speedtest
	rm -rf /etc/cortex /etc/cortex-clientid
	rm -rf /tmp/cortex /tmp/cortex-clientid /tmp/cortex-latency /tmp/cortex-speedtest
	rm -rf /var/run/cortex-* 2>/dev/null
	rm -f /var/lock/procd_cortex-*.lock 2>/dev/null
	rm -f /tmp/.uci/cortex* 2>/dev/null
	rm -f /tmp/luci-cortex-* 2>/dev/null

	# firewall sections added by 83_luci-cortex-dns
	if [ -f /etc/config/firewall ]; then
		fw=0
		for sec in cortex_dns_redirect cortex_dot_block; do
			if uci -q get "firewall.$sec" >/dev/null 2>&1; then
				uci -q delete "firewall.$sec"
				fw=1
			fi
		done
		if [ "$fw" = 1 ]; then
			uci commit firewall
			/etc/init.d/firewall reload >/dev/null 2>&1 || true
		fi
	fi

	# crontab lines from 84_luci-cortex-health and cortex-speedtest
	cron_changed=0
	if [ -f /etc/crontabs/root ] && grep -qE '(/usr/libexec/cortex-health|# cortex-speedtest)' /etc/crontabs/root; then
		tmp=/tmp/cortex-crontab.$$
		grep -vE '(/usr/libexec/cortex-health|# cortex-speedtest)' /etc/crontabs/root > "$tmp" 2>/dev/null || true
		if [ -s "$tmp" ]; then
			cat "$tmp" > /etc/crontabs/root
		else
			rm -f /etc/crontabs/root
		fi
		rm -f "$tmp"
		cron_changed=1
	fi

	# collectd changes from 81_luci-cortex-statistics, only when our markers exist
	if [ -f /etc/config/luci_statistics ]; then
		ls=0
		if [ "$(uci -q get luci_statistics.collectd_rrdtool.cortex_peak)" = 1 ]; then
			uci -q delete luci_statistics.collectd_rrdtool.cortex_peak
			uci -q set luci_statistics.collectd_rrdtool.RRASingle=1
			ls=1
		fi
		if [ "$(uci -q get luci_statistics.collectd.cortex_defaults)" = 1 ]; then
			uci -q delete luci_statistics.collectd.cortex_defaults
			[ "$(uci -q get luci_statistics.collectd.Interval)" = 60 ] &&
				uci -q set luci_statistics.collectd.Interval=30
			ls=1
		fi
		[ "$ls" = 1 ] && uci commit luci_statistics
	fi

	# uhttpd ucode handler added by 80_luci-cortex-uhttpd
	uhttpd_changed=0
	if [ -f /etc/config/uhttpd ] && uci -q get uhttpd.main >/dev/null 2>&1; then
		prefix='/cgi-bin/luci=/usr/share/ucode/luci/uhttpd.uc'
		case " $(uci -q get uhttpd.main.ucode_prefix) " in
			*" $prefix "*)
				uci -q del_list uhttpd.main.ucode_prefix="$prefix"
				uci commit uhttpd
				uhttpd_changed=1
				;;
		esac
	fi

	# theme registration (the theme postrm does this too; double-check)
	if [ -f /etc/config/luci ] && uci -q get luci.main >/dev/null 2>&1; then
		luci=0
		for k in Cortex CortexDark CortexLight; do
			if uci -q get "luci.themes.$k" >/dev/null 2>&1; then
				uci -q delete "luci.themes.$k"
				luci=1
			fi
		done
		case "$(uci -q get luci.main.mediaurlbase)" in
			/luci-static/cortex*)
				uci -q set luci.main.mediaurlbase=/luci-static/bootstrap
				luci=1
				;;
		esac
		[ "$luci" = 1 ] && uci commit luci
	fi

	[ "$purge" = 1 ] && rm -rf /www/luci-static/cortex-custom

	rm -f /tmp/luci-indexcache* 2>/dev/null
	rm -rf /tmp/luci-modulecache/* 2>/dev/null
	/etc/init.d/rpcd reload >/dev/null 2>&1 || true
	[ "$uhttpd_changed" = 1 ] && /etc/init.d/uhttpd reload >/dev/null 2>&1 || true
	[ "$cron_changed" = 1 ] && /etc/init.d/cron restart >/dev/null 2>&1 || true

	echo "Cortex removed; LuCI theme: $(uci -q get luci.main.mediaurlbase)."
}

[ $# -gt 0 ] || { echo "usage: sh cortex.sh {install|uninstall} [options]"; exit 1; }
cmd=$1
shift
case "$cmd" in
	install) cmd_install "$@" ;;
	uninstall) cmd_uninstall "$@" ;;
	-h|--help) echo "usage: sh cortex.sh {install|uninstall} [options]" ;;
	*) fail "unknown command: $cmd (expected install or uninstall)" ;;
esac
