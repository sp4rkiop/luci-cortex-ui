# Cortex UI — a universal LuCI theme and app

A LuCI theme with a dark icon rail, section sub-navigation, card-based content
and light/dark modes, plus the app views that use it: dashboard, topology,
devices, client list, ports, traffic insights, an event log and a settings area
covering Wi-Fi (including Channel AI), networks, internet, firewall policy and
management.

It is a universal port of [dtechterminal/luci-cortex](https://github.com/dtechterminal/luci-cortex),
the web UI written for the OpenWrt port to the
[Nokia G-2425G](https://github.com/dtechterminal/g2425g-openwrt). Upstream is
targeted at one board; this project generalises it to any router.

## Install

Prebuilt `all`-arch `.apk` packages are published as GitHub Release assets.
On the router (OpenWrt **25.12.x**), as root over SSH:

```sh
uclient-fetch -q -O - https://raw.githubusercontent.com/sp4rkiop/luci-cortex-ui/main/scripts/cortex.sh | sh
```

(`curl -fsSL <same-url> | sh` works too where curl is present.) The script shows
a menu — install, restore, repair, optionals — checks that your release is
supported, downloads the packages from the latest release, and walks you
through it.

> **Back up your router first.** Snapshot and package updates can change LuCI.
> If anything breaks, you are responsible; restore from your backup or run the
> script's *Restore* option to return to stock LuCI.

## Supported releases

| OpenWrt | Status |
|---|---|
| 25.12.x | Supported (built and tested) |
| snapshot / main | Not supported — LuCI moves; prebuilt packages may break |
| 24.10 and older | Not supported — no `apk`, wrong package format |

The script reads your release and the project's support manifest, so the
supported list stays current without a new script.

## Packages

| Package | What it is |
|---|---|
| `luci-theme-cortex` | the theme |
| `luci-app-cortex` | the views |
| `cortex-common` | shared ucode helpers |
| `cortex-speedtest` | speed test |
| `cortex-latency` | latency monitor |
| `cortex-clientid` | client identification: names, vendors, device types |
| `cortex-chanai` | Channel AI: automatic Wi-Fi channel optimisation |

## Optional data packages

The theme and app work without these OpenWrt packages, but they fill some
panels:

| Package | What it fills |
|---|---|
| `luci-app-nlbwmon` | Insights, Top Apps, Data Usage |
| `luci-app-statistics` (collectd + RRD) | long-range throughput history |

Without `luci-app-statistics` the Dashboard and Insights throughput charts are
not empty: they fall back to a live window of the last ~5 minutes (from the
router's own `luci-bwc` realtime counters), labelled "Live · 5 min". The
1h/1D/1W/1M range switch only appears once a statistics service is providing
history.

The installer's *Optionals* step tries both from the router's configured feeds
when available. Some release feeds do not carry the collectd packages yet, so
`luci-app-statistics` may be skipped until a feed provides them. nlbwmon also
wants a larger netlink receive buffer than the OpenWrt default allows: if its
accounting ever looks frozen, raise `net.core.rmem_max` and restart it.

## What changed from upstream

- The board-specific layer is removed: GPON/fibre, the FXS phone port, the A/B
  firmware slot, and the hardware-NAT status of that SoC.
- Branding is neutral. Upstream shipped Nokia trademarks, which its own `NOTICE`
  states are not covered by its licence; they are not carried here.
- Optional add-on pages are dropped in favour of the OpenWrt-native packages,
  which the theme picks up automatically.

Upstream copyright and licence notices are retained. See `LICENSE` and each
package's `NOTICE`.

## Licence

`luci-theme-cortex` and `luci-app-cortex` are Apache-2.0. The `cortex-*`
services are GPL-2.0-only. Bundled third-party assets carry their own licences:
Google Sans (SIL OFL 1.1), Lucide icons (ISC), the OpenWrt logo (CC BY-SA 4.0).
See `LICENSE` and `packages/luci-theme-cortex/NOTICE`.

This project is not affiliated with Nokia, Ubiquiti or the OpenWrt project.