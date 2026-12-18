# Cortex — a universal LuCI theme and app

> **Work in progress.** This is an early port. Nothing here is released yet.

A LuCI theme with a dark icon rail, section sub-navigation, card-based content
and light/dark modes, plus the app views that use it: dashboard, topology,
devices, client list, ports, traffic insights, an event log and a settings
area covering Wi-Fi (including Channel AI), networks, internet, firewall
policy and management.

## Origin

This is a port of [dtechterminal/luci-cortex](https://github.com/dtechterminal/luci-cortex),
the web UI written for the OpenWrt port to the
[Nokia G-2425G](https://github.com/dtechterminal/g2425g-openwrt). Upstream is
targeted at one board; this project generalises it to any router running
OpenWrt snapshot.

What changed from upstream:

- The board-specific layer is removed: GPON/fibre, the FXS phone port, the
  A/B firmware slot, and the hardware-NAT status of that SoC.
- Branding is neutral. Upstream shipped Nokia trademarks, which its own
  `NOTICE` states are not covered by its licence; they are not carried here.
- Optional add-on pages are dropped in favour of the OpenWrt-native packages,
  which the theme picks up automatically.

Upstream copyright and licence notices are retained. See `LICENSE` and each
package's `NOTICE`.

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
| `luci-app-statistics` (collectd + RRD) | throughput history charts |

`sh cortex.sh install --extras` tries both from the router's configured feeds
when they are available. Some release feeds do not carry the collectd packages
yet (25.12.6 aarch64 at the time of writing), so `luci-app-statistics` may be
skipped until a feed provides them.

## Licence

`luci-theme-cortex` and `luci-app-cortex` are Apache-2.0. The `cortex-*`
services are GPL-2.0-only. Bundled third-party assets carry their own licences:
Google Sans (SIL OFL 1.1), Lucide icons (ISC), the OpenWrt logo (CC BY-SA 4.0).
See `LICENSE` and `packages/luci-theme-cortex/NOTICE`.

This project is not affiliated with Nokia, Ubiquiti or the OpenWrt project.