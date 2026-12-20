# Working on the Cortex port

Read this first. Update it whenever a decision changes or a verified fact is
revised. Section 4 is the memory that auto-compaction would otherwise lose —
those facts were established by reading upstream source, not guessed.

## 1. What this project is

Port the Cortex LuCI theme and app from `dtechterminal/luci-cortex` into a
**package** set: a theme plus a trimmed app that works on any router
running OpenWrt snapshot, with neutral branding, shipped as prebuilt ipks.

Nothing is vendored yet. This directory is the new home. Upstream is read-only
reference; never edit it.

| Upstream | |
|---|---|
| Package feed | https://github.com/dtechterminal/luci-cortex (branch `main`) |
| Firmware that pins the feed | https://github.com/dtechterminal/g2425g-openwrt |
| Theme package | `packages/luci-theme-cortex/` |
| App package | `packages/luci-app-cortex/` |

Licence: the theme and app are **Apache-2.0**; the `cortex-*` services are
GPL-2.0-only. Keep `LICENSE`, `NOTICE` and the credits from upstream. Bundled
third-party assets carry their own licences (Google Sans OFL-1.1, Lucide ISC,
OpenWrt logo CC BY-SA 4.0).

**Repository state.** Vendored from upstream
`431b5fb221510fa05daa0a596d8ab01131f27b07` on 2026-12-10: 257 tracked files,
all LF. All LuCI JS files parse cleanly under
`node -e "new Function(fs.readFileSync(f,'utf8'))"` — that is the syntax check
to rerun after every edit. The 6 files under `tests/` that fail it are
ES-module harnesses with shebangs, not views; ignore them.

**Generic strip (2026-12-18).** User asked to strip the bundle down to a clean
generic OpenWrt theme. Done, verified (JS parses, JSON valid, no dangling
`require`/menu/acl refs):
- **Setup flow removed:** `view/cortex/setup.js`, `rpcd cortex-setup.uc`,
  `uci-defaults/82_luci-cortex-setup`, the `luci-app-cortex-setup` acl block,
  `admin/setup` menu node, the theme's `setupGate`/update popup in
  `menu-cortex.js`, the `u-wizard` frame branches in `header.ut` and the dead
  wizard CSS in the theme's `cascade.css` and the app's `set.css`.
- **De-branded to OpenWrt:** `brand-logo.svg` is now the OpenWrt wordmark
  (copied from `openwrt-logo.svg`); `logo.svg` glyph/mark is a neutral
  OpenWrt-navy mark; new `favicon.svg` replaces the Nokia `favicon.ico`
  (`header.ut` now serves it); `router.webp` and the app's `router-sm.webp`
  G-2425G photos are gone (login hero and dashboard use the generic glyph).
  `.u-brand` tile uses the header background (`var(--u-header)`) so the glyph
  sits seamlessly in both light and dark headers (r9; r8's white tile was
  reverted); `--u-logo-c` is OpenWrt blue.
- **Pages removed (menu + view + acl):** VPN, CyberSecure, Phone (+ Web Phone),
  Updates, and the AirView rail icon (the rail slot was restored in theme r11
  as an alias to stock channel analysis). `luci-app-cortex-vpn.json` acl is gone;
  its `luci.wireguard` grants moved into the main acl (Overview still creates
  WireGuard servers). `cortex/sipua.js` deleted (orphaned).
- **Kept (core views):** dashboard, topology, devices, clients, ports,
  insights, events, and Settings Overview/WiFi/Networks/Internet/Policy
  Engine/Management. The shared modules behind the removed pages
  (`voice.js`, `wg.js`, `slot.js`) stay — dashboard/management/overview still
  use them, so their WireGuard/widget pieces remain (only the dedicated pages
  and their menu links are gone). Dead links into the removed pages were
  neutralised (devices/dashboard/management/dashw).
- **Fixed a latent crash:** `set/overview.js` required the deleted
  `cortex.tailscale`; the require and its `isDev` use are gone.

**Update/report removed, Channel AI restored (2026-12-18, commit `398e6ce`).**
- **Removed packages:** `packages/cortex-update` and `packages/cortex-report`
  are deleted. Their app UI modules (`cortex/update.js`, `cortex/update.css`,
  `cortex/report.js`) are gone; the dashboard firmware state row and update
  poll, the Management `upd.status()`/`report.available()` loads, Support row
  and update comments/links are removed; dead update/report CSS is trimmed.
  `luci-app-cortex` is r21. Verified on the 25.12.6 VM: both packages uninstall
  cleanly, `cortex.update`/`cortex.report` ubus objects are absent, and their
  view routes (`admin/settings/updates` etc.) and static JS return 404.
- **Restored package:** `packages/cortex-chanai` (r3) is back from `431b5fb`,
  with app `cortex/chanai.js`, `view/cortex/set/chanai.js`, `cortex/radio.js`,
  `view/cortex/set/wifi.js`, menu node `admin/settings/wifi/chanai` and the
  `cortex-chanai` ACL; `cortex/phy.js` is deleted. `luci-app-cortex` again
  depends on `+cortex-chanai`. All exported functions in `chanai.uc` (39),
  `chanai/sys.uc` (7) and `chanai/engine.uc` (1) close with `};` so they
  compile on 25.12.6's ucode. Verified on the 25.12.6 VM: every installed
  cortex module and rpcd object compiles, `cortex.chanai` answers
  `status`/`get_settings`, the daemon runs, and `admin/settings/wifi/chanai`
  serves HTTP 200 with `cortex/chanai.js` and `cortex/set/chanai.js` 200.

**Hardware strip (2026-12-18, commit `e523802`; app r23, theme r7,
clientid r8, latency r5, speedtest r6, chanai r4).**
- Deleted `cortex/hw.js`, `cortex/voice.js`, `cortex/slot.js`,
  `rpcd/ucode/cortex-hw.uc`, `libexec/cortex-upstream6`; removed their hooks
  from dashboard/devices/topology/management/wifi/wanform/data/CSS and the
  PON/fibre/voice uplink branches, phone-call UI, repo constants.
- `cortex-chanai` dropped Asterisk call detection/`calls()`/`call_active` and
  busy-on-call deferral; keep generic client-busy heuristics.
- Comments, help text and package descriptions de-branded; functional
  OUI/ASN/device-matching data and `static.ui.com` icons kept.
- Verified on the 25.12.6 VM: all 6 rebuilt `.apk` install, removed files and
  `cortex.hw`/`cortex.upstream6` objects gone, `cortex.chanai` status has no
  `call`/`call_active`, and all 16 core views load in headless Edge with no
  console exceptions or failed requests (insights 404 by design without
  nlbw).
- Build feed: commit first, then `git archive HEAD packages | tar -x -C
  ~/cortex-feed`, `feeds update/install cortex`, `make defconfig`, then
  `make package/<name>/compile NO_DEPS=1`.

## 2. Decisions — locked 2026-12-10

| Question | Decision |
|---|---|
| Scope | Theme **+ app**, trimmed to generic-router segments |
| LuCI floor | **Snapshot / main only.** No 23.05 or 24.10 support |
| Delivery | Prebuilt `all`-arch `.ipk` in GitHub Releases, plus feed instructions |
| Branding | Neutral OpenWrt defaults. Nokia assets dropped |
| Optional add-ons | **No pages** for packages outside OpenWrt firmware — except `cortex-chanai` (restored 2026-12-18 at the user's request) |
| Updates / report | **Removed:** `cortex-update` and `cortex-report` are not shipped and their UI is hidden (2026-12-18) |
| Bundled services | `cortex-common`, `cortex-speedtest`, `cortex-latency`, `cortex-clientid`, `cortex-chanai` ship with the app |

`cortex-multiwan` is dropped on my recommendation, not a user rule. mwan3 is the
OpenWrt-native equivalent and adapts to the theme with zero work (see 4.6), so
users lose nothing. Easy to reverse.

## 3. Package set

**Shipped — prebuilt `all`-arch ipks**

| Package | Role |
|---|---|
| `luci-theme-cortex` | Theme: de-branded, generic rail |
| `luci-app-cortex` | Trimmed app. `DEPENDS += +cortex-common +cortex-speedtest +cortex-latency +cortex-clientid +cortex-chanai` |
| `cortex-common` | Shared ucode helpers |
| `cortex-speedtest` | Speed test; userspace fallback built in |
| `cortex-latency` | Latency monitor |
| `cortex-clientid` | Client names, vendors, device types |
| `cortex-chanai` | Channel AI: passive Wi-Fi channel optimisation (ucode daemon, procd, rpcd `cortex.chanai`) |

**Dropped**

`cortex-update`, `cortex-report`, `cortex-tailscale`, `cortex-amneziawg`,
`kmod-amneziawg`, `amneziawg-tools`, `cortex-nas`, `cortex-multiwan`.

## 4. Verified facts — do not re-derive

1. **The theme has no app dependency.** `luci-theme-cortex/Makefile` sets
   `LUCI_DEPENDS:=+luci-base` only. It ships 32 files, ~222 KB installed.
2. **LuCI API floor is satisfied on snapshot.** Everything the theme uses exists
   in `modules/luci-base` on master: `luci.core` (`getuid`, `getspnam`,
   `get_translations` — a C module built from `src/lib/luci.c` to
   `/usr/lib/ucode/luci/core.so`), `dispatcher.distname/distversion/luciname/
   lookup/request_path`, `ctx.authsession`, `L.env.resource_version`,
   `L.env.dispatchpath` (set in luci-base's own `header.ut`), `.ut` templates.
3. **Third-party packages adapt with zero work.** `menu-cortex.js`
   `settingsPages()` walks every category under `admin` at runtime via
   `ui.menu.getChildren`, skipping only `NOT_SETTINGS`. `groupPages()` matches
   exact path, then category, then falls through to "Other" — nothing is hidden.
4. **The page body is themed, not stock LuCI.** `cascade.css` has 580 selectors;
   27 of 30 probed standard LuCI/CBI classes are covered. **Missing:**
   `.zoneblk`, `.node-list-header`, `.node-list-description`, `.node-decoration`.
5. **CSS load order** in `header.ut`: `cascade.css` → the node's own `css` →
   inline `css`. A package shipping its own CSS still wins.
6. **mwan3 traced end to end.** It registers `admin/network/mwan3` (6 children)
   and `admin/status/mwan3` (4 children). Result: Networks › "MultiWAN Manager",
   Status › "MultiWAN Manager", sub-pages as capsule tabs, its own
   `view/mwan3/mwan3.css` loading after ours. No theme changes needed.
7. **The rail is the one real gap.** `RAIL` is a hardcoded list of Cortex views;
   a rail slot whose node is absent is simply skipped. On a vanilla router the
   rail collapses to Settings + Logs. `RAIL_ALIAS` targets
   `settings/wifi` and `settings/management#password` — Cortex paths.
8. **`cortex-speedtest` splits into two packages** from one Makefile:
   `kmod-cortex-speedtest` (arch-specific `.ko`) and `cortex-speedtest`
   (`PKGARCH:=all`). The kmod is **not** in `DEPENDS` and is not autoloaded —
   the client falls back to its own userspace loop. Ship only the `all` one.
9. **Every `cortex-*` service is `PKGARCH:=all`** with no `KernelPackage`, except
   the speedtest kmod and the AmneziaWG pair.
10. **The theme has no `po/` directory** — its UI strings are English-only.
11. **Minification is deliberately off** in both Makefiles: jsmin mis-parses
    nested template literals, csstidy mangles modern CSS. Both use a `perl`
    comment/whitespace strip in `Build/Prepare` instead. Keep that.
12. **Branding assets are trademarked, not just cosmetic.** `brand-logo.svg` is
    Nokia's 2023 wordmark, `favicon.ico` is Nokia's site icon, `router.webp` is
    a G-2425G product photo. Upstream `NOTICE` states these are **not** covered
    by the Apache-2.0 licence. The theme already has a user-upload path at
    `/www/luci-static/cortex-custom/` (`logo.svg`, `logo.png`, `favicon.svg`).
13. **Line endings will break these packages on the router.** This machine has
    `core.autocrlf=true`, which converted every vendored shell script, init.d
    file and uci-default to CRLF on disk; `/bin/sh` rejects those with
    `bad interpreter`. Fixed by `.gitattributes` (`* text=auto eol=lf`) plus
    local `core.autocrlf=false` and `core.eol=lf`, then a forced re-checkout.
    A fresh Windows clone repeats this unless the attributes are honoured —
    check with `git ls-files --eol` (no `w/crlf` allowed) before any release.
14. **`logo.svg` carries a neutral glyph.** It defines `#glyph` (the header app
    tile in `header.ut`) and `#mark` (the login fallback in `sysauth.ut`), and
    is not trademarked. It is the natural base for a neutral default brand.
15. **`cortex/chanai.js` is the Channel AI module and the phy helper API.**
    It holds the calls and state/error text tables for `cortex.chanai`, plus
    the pure Wi-Fi phy helpers (`radio`, `isDfs`, `dfsOk`, `w160Ok`, `edge`,
    `default2g`, `blocks`, `caps`) used by `wifi.js`, `radio.js`,
    `dashboard.js` and `dashw.js` for channel plans and DFS/160 MHz limits.
    Restored from upstream 2026-12-18; `cortex/phy.js` was only its temporary
    split-out and is deleted. Without the package, consumers fall back to
    `dfsOk` false, `w160Ok` false, `caps` null, `blocks` null, `default2g`
    `[1,6,11]` and `isDfs` the 5250–5730 MHz range.
16. **The shipped test harnesses still name removed files.** `tests/data/test.js`,
    `tests/setup/smoke.js` and `tests/ssot/rules.d/*.tsv` reference
    `cortex/chanai.js`, `update.js`/`report.js` and the dropped pages. They are
    not installed and will fail; decide whether to repair or drop them before
    relying on CI.
17. **Upstream targets main's ucode, not 25.12's (verified 2026-12-18).**
    `g2425g-openwrt` builds on openwrt `main` @`43276866` (2026-12-01), whose
    ucode is 2026.12.13. The production router and the 25.12.6 VM both run
    OpenWrt 25.12.6 r33311 with **ucode 2026.01.16**. Old ucode rejects both
    destructuring (`let [ h, m ] = ...` and `const { a } = ...`:
    "Expecting variable name") and an `export function` closing `}` without
    `;`. Upstream had 7 destructuring sites in installed modules:
    `cortex-speedtest/.../speedtest.uc` (188, 326, 562),
    `cortex-update/.../update.uc` (346),
    `cortex-clientid/files/rpcd-cortex-clientid.uc` (356),
    `luci-app-cortex/.../rpcd/ucode/cortex-isp.uc` (90, 127). The Qwen session
    had patched `}` to `};` but missed all 7, so those modules failed to
    compile and the services answered nothing. Rewritten 2026-12-18 to field/
    index access; `};` kept because both ucodes accept it. Restored
    `cortex-chanai` needed the same `};` on its 47 exported functions (39 in
    `chanai.uc`, 7 in `chanai/sys.uc`, 1 in `chanai/engine.uc`). Verified on the
    25.12.6 VM: every `/usr/share/ucode/cortex/*.uc` (including
    `cortex/chanai/*.uc`) and every `/usr/share/rpcd/ucode/*.uc` compiles under
    `ucode -c`, rpcd reloads all `cortex.*` objects and the admin dashboard
    renders in the Cortex theme. Compile-check a *module* via a wrapper
    (`import * as m from "path";`) and an rpcd object as a raw script — direct
    `ucode -c` on a module falsely reports `export`/`return` errors on this
    ucode.
18. **Never rsync the Windows working tree into the build feed.** Git on
    `/mnt/d` checked out with `core.symlinks=false`/`core.filemode=false`
    flattened the 4 theme symlinks into 6-byte files containing `cortex`
    (`luci-theme-cortex/htdocs/luci-static/cortex-{dark,light}` and
    `ucode/template/themes/cortex-{dark,light}`) and recorded 29 files as 644
    instead of 755. Drvfs shows every file as 777, so `rsync -a` from `/mnt/d`
    hid the exec-bit loss (installed app scripts were 777) and shipped the
    broken symlinks (theme aliases CortexDark/CortexLight dead, and theme
    postrm deletes those uci entries). Fixed in commit `994f69a` (index
    restored to 120000 symlinks, `git update-index --chmod=+x` on 29 files);
    export the feed with `git archive HEAD packages | tar -x -C ~/cortex-feed`
    so modes/symlinks come from git. VM now shows
    `/www/luci-static/cortex-dark -> cortex`,
    `/usr/share/ucode/luci/template/themes/cortex-dark -> cortex` and 755
    init.d/libexec/uci-defaults/sbin scripts.
19. **`cortex-update`'s repo option was upstream, not a Qwen change — resolved.**
    `cortex-update.settings.repo` (default `dtechterminal/g2425g-openwrt`) and
    `REPO` existed at `431b5fb`. Scope resolved 2026-12-18: both `cortex-update`
    and `cortex-report` are removed, along with the app's `update.js` and
    `report.js`, so there is no repo coupling left to neutralise. The app's
    `data.js` `REPO_FALLBACK` remains only for documentation links.
20. **Generic cleanup, branding and login (commit `8b93086`, app r22, theme r6).**
    - `overview.js`, `wifi.js`, `devices.js` and `vlanui.js` load `wireless`
      optionally via `set.loadOpt([ 'wireless' ])`; the 25.12.6 VM has no
      `/etc/config/wireless`, and an unconditional `uci.load` threw `uci/get`
      code 4 on Overview/WiFi. Verified zero console/network errors on
      Overview, WiFi, Management, Internet and Channel AI (dashboard still logs
      a pre-existing `/cgi-bin/cgi-exec` 404 from another call).
    - `internet.js` lost Fibre/GPON, GPON identity override, serial reveal,
      `upstream6` (IPv6 Through the Router in Front) and the `pon`/`ponTx`
      editor args. Flow Offloading is now a plain fw4 radio form
      (`flow_offloading`, `flow_offloading_hw`), with no `cortex.hw`,
      `g2425g_ppe_default` or PPE copy. `management.js` lost the TR-069 section
      and `voice.status()`; `voice.js` and `hw.js` remained at r22 and were
      deleted in the 2026-12-18 hardware strip (commit `e523802`).
    - Header wordmark (`.u-logo`) is gone; `.u-brand` tile shows the selfhst
      `openwrt.svg` icon (`logo.svg#glyph`, #00ace2/#002843) on the header
      background (`var(--u-header)`, theme r9), and `favicon.svg`
      is the same icon. `brand-logo.svg` stays the OpenWrt full logo (CC BY-SA
      4.0) used by login; `NOTICE` updated with selfhst CC BY 4.0 attribution.
      Header cache key already includes `logo.svg`; favicon URL is versioned.
    - Login (`sysauth.ut` + `login.css`) is a centered single column: full
      OpenWrt logo with `v{version.distversion}` right-aligned beneath the
      logo's right edge, rounded card with Username/Password placeholders and
      eye toggle (inline script toggles `#luci_password` type), full-width
      Sign In. Desktop (min-width 900px) uses the larger scale (360px box,
      56px logo, 60px fields, 46px button); mobile (max-width 480px) top-aligns
      the box so on-screen keyboards do not hide the form/button (theme r10).
      Old split pane, hero, hostname and footer logo classes are gone. Verified
      visually in dark desktop/mobile and at a 430px keyboard-height viewport;
      light tokens keep the same layout.
    - Build note: `make package/luci-app-cortex/compile` drags in
      `package/kernel/linux` via kmod-wireguard; with deps already built use
      `NO_DEPS=1`. Installing r22 with `apk add --upgrade` on the 25.12.6 VM also
      upgraded its luci-base/ucode feed packages to 26.345.78775 / ucode
      2026.07.09, so that VM is no longer the exact 25.12.6 package twin.
21. **Router health card (commit `b9bd278`, moved to the console column in
    r25, app r25).** `cortex.health router` returns CPU % (delta of
    `/proc/stat` between calls), `load1`, memory (`/proc/meminfo`
    MemTotal/MemAvailable, bytes), storage from `fs.statvfs` (`/` flash,
    `/tmp` RAM disk), conntrack count/max and 30-sample CPU/memory histories
    (one sample per GAP=2 s, module state in rpcd). The card is **not** a
    dashboard widget — it sits in the console column (`.u-dcol`) above
    Default WiFi Speeds, before the Dashboard Widgets button, and is
    redrawn every 5 s. ACL grants `cortex.health router`. Verified on the
    25.12.6 VM with the built r25 `.apk`: live values and sparklines render
    in the left column, no new console errors (only the pre-existing
    `cgi-exec` 404). r26 fixed the `load()`/`render()` slot offset: `loadCss`
    sits between `certs` and `router`, so the initial render had shown the
    unavailable message until the 5 s poll. Gotcha: ucode integer `/`
    truncates, so percentage math multiplies by `100.0` before
    `int(... + 0.5)`.

    r27 added a `df -Pk` fallback when `fs.statvfs` is absent — the filogic
    test router's ucode-mod-fs 2026.01.16 lacks it, while the VM's newer
    module has it. Verified live on the test router: `cortex.health router`
    returns storage for `/` and `/tmp`, and the card draws full values.

22. **Installer/restore script — `scripts/cortex.sh` (2026-12-19).**
    `sh cortex.sh install [--offline] [--extras]` checks root + `apk`, finds exactly one
    `*.apk` for each of the 7 packages next to the script (optional
    `deps/*.apk`), runs `apk add --allow-untrusted` (`--no-network` for
    `--offline`), clears LuCI caches and reloads rpcd. `--extras` (online
    only) best-effort installs `luci-app-nlbwmon` and
    `luci-app-statistics` from the router's feeds; a feed without them is
    reported and skipped, not fatal. `sh cortex.sh uninstall
    [--purge]` runs `apk del` for installed Cortex packages, deletes Cortex
    configs/state/firewall sections/crontab lines/collectd markers/uhttpd
    `ucode_prefix`, resets `luci.main.mediaurlbase` to `/luci-static/bootstrap`
    and removes `luci.themes.Cortex*`, reloads rpcd/uhttpd/cron; keeps
    `/www/luci-static/cortex-custom` unless `--purge`. Verified on the 25.12.6
    VM (install, offline rerun, uninstall, uninstall --purge, reinstall; config
    and package baseline diff empty) and on the filogic test router
    (OpenWrt 25.12.6 r33311: install pulled feed deps, 14 routes 200, live
    Router health card, uninstall restored stock Bootstrap header/menu and
    removed all Cortex files/objects/processes; package list and config diff
    matched baseline except firewall comment/quoting canonicalization from UCI
    commit). On installs the uninstall `apk del` drops auto-pulled feed deps.
    Runtime state not owned by apk (`/etc/cortex-clientid`, `/var/run/cortex-*`,
    `/var/lock/procd_cortex-*.lock`, `/tmp/.uci/cortex*`) is removed too
    (verified on the VM 2026-12-19). The restored test router header matches
    its pre-install baseline (`Status`, `System`, `Network`, `Log out`, no
    `Services`); `Services` only renders when a package registers an
    `admin/services/*` child, and `Refreshing` is stock LuCI's `poll-start`
    indicator in `luci.js` (also present in the baseline).

23. **Dashboard r31 (2026-12-19, luci-app-cortex r31).** Router health
    moved above Default WiFi Speeds; Processor/Memory stay side by side at
    their original size (`.u-hw-duo`, 28px sparklines) with their original
    static appearance: 1.5px blue polyline, .12 blue area polygon, newest
    sample dot, linear segments across the full width, `cortex-health.uc`
    unchanged (no sample timestamps), 5 s health poll (r28–r30's stepped,
    gradient, scrolling restyle was reverted at the user's request).
    `.u-ip6` `max-width` 60% → 100% stops desktop ellipsis without shrinking the
    full mobile address. The 5 GHz channel strip keeps all 25 bars/highlights
    but hides alternating labels at ≤640px (`dashw.js` adds `.u-dchan-b5`).
    Verified on the test router in headless Edge: r31 renders the original
    side-by-side 131×28 px (desktop) / 164×28 px (mobile) line/area/dot
    sparklines; IPv6 and channel labels were checked at
    1280/1000/641/640/390/360/320px (untruncated, no overlaps, no horizontal
    overflow), with only the pre-existing `cgi-exec` 404 in the console.

24. **AirView rail slot and optional data packages (theme r11, 2026-12-19).**
    `menu-cortex.js` restores upstream's tower slot between Ports and
    Insights: icon `radio-tower`, label AirView, alias
    `status/channel_analysis` then `settings/wifi`. Verified on
    the test router with theme r11: the rail shows AirView, it links to stock
    Channel Analysis, and that page renders. `cortex.sh install --extras`
    best-effort installs `luci-app-nlbwmon` and `luci-app-statistics` from
    the router's feeds; nlbwmon works on 25.12.6 (Top Apps and Insights
    tables populate), but the release feeds lack the collectd packages, so
    `apk add --simulate luci-app-statistics` fails (rc=9) and the
    Activity/throughput history charts stay empty until a feed provides
    them. Upstream's G-2425G firmware bakes nlbwmon, luci-app-nlbwmon,
    luci-app-statistics, collectd and rrdtool into the image, which is why
    its graphs populate there; the port depends on the router's
    feeds instead.

25. **Live throughput fallback + nlbwmon stall fix (2026-12-19, luci-app-cortex
    r32).** Two changes, both verified on the test router.
    - **Live fallback:** when collectd/RRD has no data (the port has
      no collectd in the release feeds), the dashboard Throughput and the
      Insights Internet Activity charts fall back to `luci.getRealtimeStats`
      (`/usr/bin/luci-bwc`, ~5 min of 1 s byte counters in RAM). `chart.js`
      gains `realtime(device, mode)` returning the same `{times, cols}` shape
      as `rrd()` (bytes/s, counter resets clamped to 0) plus a `LIVE` range
      descriptor; the views render it unchanged. In fallback the 1h/1D/1W/1M
      range switch and the avg/peak metric menu are hidden and a muted
      "Live · 5 min" tag shows instead. Gotcha: `rpc.declare` with
      `expect:{result:[]}` **unwraps** the reply — the call resolves to the
      rows array, not `{result:[...]}`, so `realtime()` reads
      `Array.isArray(res) ? res : res?.result`. ACL grants
      `luci.getRealtimeStats`. Verified: both charts draw 2 live lines, ranges
      hidden, tag shown, no "Needs More Data"; on a router WITH collectd the
      normal RRD path and range switch are unchanged.
    - **nlbwmon stall:** on the test router nlbwmon's per-MAC accounting had
      frozen (identical totals across minutes while WAN counters moved, Monthly
      Data Usage stuck at 434 MB, client Traffic Activity 0 bps). Root enabler:
      `net.core.rmem_max` was 212992, capping nlbwmon's 524288-byte netlink
      conntrack buffer (its startup warning). Fix applied:
      `net.core.rmem_max=1048576` (persisted in /etc/sysctl.conf) +
      `/etc/init.d/nlbwmon restart`; totals then advanced with traffic and the
      cortex-clientid history rings filled. Monthly Data Usage rose to ~1.5 GB.
      This is a router/feed issue, not Cortex code — `cortex.sh install
      --extras` installing nlbwmon is still best-effort.
    - Side effect: `apk add --upgrade` of the app on 25.12.6 also pulled newer
      feed deps (luci-base 26.345, ucode 2026.07.09); the dashboard stayed
      healthy (health card, sparklines, widgets all render). Pre-existing
      `uci/get` Access-denied / Resource-not-found console errors are unrelated
      to these changes (no Cortex code calls uci/file there).
26. **Live-window chart controls + router model (2026-12-19, luci-app-cortex
    r34, commit `1ee94df`).** Two dashboard refinements, verified on the
    the test router in headless Edge.
    - **Live-window controls:** in the live fallback the range switch, the
      avg/peak metric menu and the data-less latency legend chip are hidden (a
      muted "Live · 5 min" tag shows). `.u-cap`/`.u-cx-chip` carry an author
      `display`, so the `hidden` attribute alone does not remove them — app.css
      adds `.u-chart-bar .u-cap[hidden], .u-ins-ranges .u-cap[hidden],
      .u-cx-chip[hidden] { display:none; }`. Verified: Traffic-source select
      visible, Chart-metric select hidden, range cap and latency chip not
      rendered, 2 live lines draw.
    - **Router model:** the console-column device card (`.u-dident`, above
      Gateway IP) shows `b.model || b.hostname` from `system board` — the same
      source as the LuCI overview's `boardinfo.model` — not the hostname. On
      the test router it renders the model. The top header
      `.u-appname-t` stays the hostname: a model there (theme r12) was the wrong
      target and was reverted, so the theme is back at r11 (header.ut == the
      vendored baseline, no theme diff). apk downgraded r12→r11 cleanly.
27. **Published + installer TUI + CI (2026-12-19, commits `32124f1`/`9bed1ee`/
    `736ddb4`/`4aa9ba0`).** Public repo: forked dtechterminal/luci-cortex, then
    renamed to **sp4rkiop/luci-cortex-ui** (isFork=true). Our `main` has
    unrelated history to upstream (vendored copy), so it was force-pushed to set
    the fork's content; the fork label + upstream link survive. `origin`=fork,
    `upstream`=dtechterminal.
    - **scripts/cortex.sh** rewritten as pure `sh` (busybox-ash): ASCII menu
      (Install / Restore / Repair / Optionals / Re-check / Exit), a support check
      reading `/etc/openwrt_release` matched against `supported.txt` globs
      (supported = `25.12.*`), a backup disclaimer before any write, apk download
      from the GitHub release via uclient-fetch (local `supported.txt`/apks as
      offline fallback), and a log printed inline + a pre-filled issue URL on
      failure. Non-interactive subcommands: install/uninstall/repair/optionals/
      support. Syntax-checked under `sh` and `dash`.
    - **supported.txt** (repo root + release asset) is the manifest:
      `supported=25.12.*`, `release=v25.12-2026-12-19`, seven `asset=` apk names.
      Fetched from raw `main`, local fallback.
    - **Release** `v25.12-2026-12-19` holds the 7 current apks (app r34, theme
      r11, common r2, speedtest r6, latency r5, clientid r8, chanai r4) +
      supported.txt. Verified end-to-end on the test router: uclient-fetch pulls the
      script, manifest and an apk from GitHub, and the downloaded script reports
      "25.12.6 — yes (matches 25.12.*)". Menu render + repair (caches/services/
      theme) verified on the router.
    - **CI**: `build.yml` (re-pinned from ipk/24.10 to apk/25.12) runs ONLY on
      manual `workflow_dispatch` (openwrt_ref, publish, tag_name) — the approval
      gate; release needs publish=true + tag_name. `watch-release.yml` (weekly
      cron + dispatch) finds the latest OpenWrt stable from
      downloads.openwrt.org/releases/, compares to supported.txt, and if
      uncovered opens an issue (never auto-publishes). Stale `ipks/`,
      `ipks-apk/`, `openwrt-ipk2apk/` are gitignored (left on disk; recursive
      delete was blocked by the harness).
    - curl one-liner: `uclient-fetch -q -O -
      https://raw.githubusercontent.com/sp4rkiop/luci-cortex-ui/main/scripts/cortex.sh | sh`

28. **Dashboard chart rewrite (2026-12-19, commit `f04d775`, luci-app-cortex
    r36).** Port of upstream 6a3ebee to the generic app (`chart.js`,
    `dashboard.js`, `dash.css`, `app.css`). Throughput chart has the latency
    strip and value legend; in the live fallback (no collectd) the range and
    metric controls stay hidden behind the "Live · 5 min" tag. Verified on the
    test router at desktop and mobile widths, no console errors.

29. **Networks VPN addresses (2026-12-19, commit `a17fb82`, luci-app-cortex
    r38).** `view/cortex/set/networks.js` shows VPN tunnel addresses instead of
    `-`, plus the VPN-row routing fix. Verified on the test router with a
    temporary WireGuard interface, then removed.

30. **WiFi as the Internet connection (2026-12-19, commit `ffe598e`,
    luci-app-cortex r39, cortex-chanai r5).** Full port of upstream 9193588,
    adapted to the stripped tree (`setup.js` hunk N/A because the setup view is
    removed; upstream tests skipped because `tests/` is stale).
    - New `cortex/wifiwan.js` (scan/security mapping/staging/clash detection/LAN
      move) and `cortex/wifiwanui.js` (form, scan UI, clash notice); `set.js`
      gains `applyUnchecked()`; `view/cortex/set/internet.js` adds the port/WiFi
      choice, `#wifi` route, drawer editor and Remove Connection; ACL grants
      `iwinfo scan`; chanai `engine.uc`/`sys.uc` leave the uplink radio alone;
      dashboard/devices/topology/overview/wifi/chanai show the WiFi uplink.
    - Staging: station `wifi-iface` on the chosen radio + `wwan` DHCP interface
      + `wwan6` on `@wwan` + both in the `wan` zone; clash notice uses live
      interface addresses and stages a LAN move, applied unchecked.
    - **Verified on the 25.12.6 test router:** a 5 GHz station joined the phone
      hotspot and got DHCP; source-routed traffic passed through `phy1-sta0`;
      WAN was cut for a primary-uplink test under a 180 s `ifup wan` watchdog
      and the router + laptop stayed online through the WiFi uplink; Dashboard,
      Internet, WiFi, Channel AI, Overview, Devices, Topology and Networks all
      rendered with zero console/network errors; Internet at 390 px had no
      horizontal overflow and the drawer fit; scan/pick/apply, short-key
      validation and Remove Connection (with LuCI Changes -> Save & Apply)
      worked end-to-end. `encOf`, `overlaps`, `clashes` and `moveTarget` were
      checked in the page context.
    - **Not exercised on hardware:** hidden-network join (typed/validation
      only), DFS-channel association, Enterprise/WEP (delegated to LuCI), the
      "Move LAN" button (logic only), IPv6 off, and WAN Mode join (no
      cortex-multiwan on the router).
    - **Radio quirk:** on this 25.12.6 build `wifi-scripts` sets hostapd
      `start_disabled=1` on APs of a radio that carries a station. Same-radio
      AP+STA self-join deadlocks, so an external AP is required. With a
      station joined on channel 149 while radio1 was configured for 36, the
      5 GHz AP did not broadcast; after removing the station it returned as
      `OpenWrt` on channel 36. AP start-on-join was not fully exercised.
    - Release `v25.12-2026-12-19` still holds older apks (app r34, chanai r4);
      republish when releasing these commits.

31. **Native multi-WAN (mwan3) + policy routing (pbr) (2026-12-20, commits
    `76c3036`, `30c0b0f`, luci-app-cortex r41).** Optional stock packages: no new
    dependencies, UI hidden until `/etc/config/mwan3` or `/etc/config/pbr`
    exists (`data.loadOpt`), and both boxes/card stay hidden when removed
    (verified with r41 on the lab router: no boxes or card, zero console/network
    errors). No po/translations for the new strings.
    - `cortex/mwan3.js` owns mwan3 policy `cortex_mw`: the default rules
      (`default_rule_v4`/`default_rule_v6`) and any rule sharing their old
      default policy (stock `https` on 443) are pointed at it; other
      policies/rules and per-interface options are untouched. Members are
      `cx_m<index>_<4|6>` (max 15 chars, `[A-Za-z0-9_]`; longer/invalid WAN
      names are rejected). Mode from UCI: failover (different metrics),
      balance (equal metrics; weights 1-1000), off/primary-only (<=1 enabled
      member; unchosen mwan3 interfaces disabled). IPv6 companions (`wan6`)
      follow their IPv4 WAN. Phantom stock `wanb`/`wanb6` sections are skipped
      unless the `network` interface exists. Invalid health targets are
      rejected; `data.IP4` is a RegExp, so validate with `(x) => data.IP4.test(x)`.
    - pbr: master switch (`pbr.config.enabled`) plus one row per `policy`
      (name, target WAN or ignore, sources, destinations, ports, proto, on).
      Hidden fields (`src_port`, `chain`, ...) are never written; verified
      `src_port '8096 8920 32400'` survives repeated saves. New rows use
      `uci.add('pbr','policy')`. Validation: unique non-empty names, at least
      one of src/dest/port/hidden src_port, port numbers/ranges 1-65535. Errors
      clear on the next edit (body input/change listener).
    - Surfaces: Dashboard console-column card (hidden unless `mw.configured`,
      polled with router health every 5 s); Internet WAN-table Primary/Active
      chips, Multi-WAN box, Policy Routing box (staging + Save & Apply) and an
      "Advanced Interfaces" link to `admin/network/network` beside Create New;
      Networks read-only Multi-WAN box. ACL adds read/write uci `mwan3`, `pbr`
      and read ubus `mwan3.status`, `luci.pbr.getInitStatus`.
    - **pbr status version skew:** the 25.12 feed's `pbr-1.2.4-r4` with
      `luci-app-pbr-1.2.2-r20` has `luci.pbr` getInitStatus report
      `enabled:false, running:false` even while pbr is active (the rpcd shell
      script calls `is_enabled`/`is_running*` helpers that pbr 1.2.4's init
      script no longer defines). Production with matching `pbr-1.2.2-r20`
      reports true. Cortex reads `enabled` from UCI and shows "Running" only
      when getInitStatus agrees, otherwise "Enabled" — never "Not running".
    - **Verified on the lab router (25.12.6, temporary dummy0 `wanb` +
      kmod-dummy):** failover (WAN primary, WANB online, target validation);
      load balance (weights 2/3 -> members metric 1, weights 2 & 3; status
      showed WANB Active); primary-only (WANB disabled in mwan3, `cortex_mw`
      only wan/wan6); pbr add/edit/remove and master on/off with Save & Apply
      (UCI deltas and the committed pbr config checked after apply; pbr 1.2.4
      generated nft rules when enabled); Dashboard, Internet and Networks at 1280 and
      390 px with no overflow and zero console/network errors. Lab restored to
      the pre-test baseline (configs md5-identical; mwan3, pbr, luci-app-pbr,
      kmod-dummy and pulled deps removed; ip-tiny reinstalled; dummy0 and
      pbr/mwan3 nft rules gone; firewall restarted; WAN/default route and
      internet verified; uptime continuous).
    - **r42 fix + main-router install (2026-12-20, commit `ab3e490`).**
      The dashboard does not load `/etc/config/network`, so the mwan3
      connection list (`conns`) came back empty there and the card showed only
      Mode and Policy routing. `have()` now loads `[ 'network', 'mwan3', 'pbr' ]`.
      At the user's request the main router was upgraded from app r34 / chanai
      r4 to app r42 / chanai r5 from freshly built local apks; the `/etc/config`
      md5s for network, firewall, wireless, mwan3, pbr, system and dhcp were
      identical before and after. Read-only headless check: Dashboard card shows
      Mode Failover, WAN Primary Online, WANB Online, Policy routing Running;
      Internet Multi-WAN/Policy Routing boxes match the existing mwan3/pbr
      config (with "Advanced Interfaces") at 1280 and 390 px with no overflow;
      Networks summary matches; zero console/network errors; routes stayed up.
    - **r43 UI fixes + main-router install (2026-12-20, commit `81445f5`).**
      - Multi-WAN rows are rebuilt from the saved metric (not the WAN table
        order), so a saved priority order sticks; the Primary tag follows the
        first checked row while editing. Load-balance weights show and edit as
        a percent of 100. Primary-only mode has a Primary WAN dropdown. The
        mode help is three lines (one per mode).
      - Dashboard Multi-WAN rows show each WAN's IPv4 (second line), ISP
        logo/name (when known), Primary/Active tag and Online chip.
      - WAN table's other-WAN ISP read `this.ispW[iface]` but `cortex.isp wans`
        replies `{ wans: { iface: ... } }`; now reads `w.wans` (and the pending
        retry checks `w.wans`).
      - **WANB ISP still unknown on the main router:** `cortex-isp` binds curl
        with `--interface <device>`; WANB's `lan1` also carries the LAN-side
        address, so the source picks the wrong address and fails. Binding by
        the WAN address instead reaches the Internet via the primary route and
        returns the primary WAN's ISP, so that change was reverted. On the
        WAN table, WAN and ONU (same port sibling) show an ISP; WANB/onu_g3
        show `-`.
      - Installed r43 on the main router (configs md5-identical; read-only
        check: Dashboard rows `WAN <ip> <isp> Primary Online`,
        `WANB <ip> Online`, `Policy routing Running`, card 298 px no overflow;
        Internet box three-line help, failover rows 1 WAN / 2 WANB, balance
        inputs 50% / 50%, primary-only dropdown WAN/WANB, up/down click moves
        WANB to 1 with Primary and restores; Networks summary matches; 390 px
        no overflow; zero console/network errors). Dashboard still has the
        pre-existing horizontal overflow at 1280 from a `.u-dring-t` widget
        table (not the Multi-WAN card). Save paths for the new percent/primary
        controls were not run on the production router.
    - **r44 ring-widget wrap + lab save-path test (2026-12-20, commit `cdfa3a3`).**
      - `dash.css`: `.u-dring` now wraps (`flex-wrap: wrap; justify-content: center`)
        and the `max-width: 1000px` duplicate was dropped, so a ring-and-table
        widget stacks when its card is too narrow instead of spilling past the
        card. Verified on the lab router at 1280/1100/1000/900/768/640/480/390 px:
        no card or page overflow at any width; the table sits beside the ring when
        there is room (1000-640 px) and below it when not (1280/1100/480/390 px).
      - Save paths exercised on the lab router (r44 + temporary dummy0 `wanb` +
        mwan3, then fully restored): failover — moving WANB up, Save & Apply,
        reload keeps the order (WANB row 1 Primary, WAN row 2 Active; members
        `cx_m0_4`→wanb metric 1, `cx_m1_4`→wan metric 2). Load balance — 40% / 60%
        inputs commit as mwan3 weights 40 / 60 with metric 1 on both. Primary only
        — the dropdown picking WANB writes `cx_m0_4`→wanb and disables wan; picking
        WAN again writes wan + wan6 and disables wanb; after apply + reload the page
        shows WAN Primary. Zero console/network errors; with mwan3 removed both
        Internet boxes stay hidden.
      - Findings: mwan3 treats a WAN with **no health targets as online**, so on
        the rig the gateway-less dummy WANB was picked as the failover primary and
        routing broke until WAN was put back (CLI uci + mwan3 restart). A real
        second uplink is healthy, but a WAN left without targets and without
        connectivity will be selected. Staged LuCI changes survive page navigation
        within one browser session; a fresh login starts with none.
      - Skipped: no live failover or load-balance traffic test and no Save/Apply
        on the main router. Release `v25.12-2026-12-19` still holds older apks.
      - Installed r44 on the main router (configs md5-identical; read-only check:
        the dashboard's pre-existing 1280 px horizontal overflow is **gone** —
        the ring widget wraps and no element passes the viewport; Multi-WAN card
        rows unchanged (`Mode Failover`, WAN/WANB, Policy routing Running);
        Internet boxes show failover 1 WAN / 2 WANB / ONU / onu_g3 with pbr on;
        390 px fine; zero console/network errors). The Multi-WAN table's 16 px
        internal `scrollWidth` excess clips nothing (buttons and cells measured
        inside the box at 1280/1024/900 px).
    - **r45 tooltips, weight guard, WAN tabs, port tiles (2026-12-20, commit
      `d2193b4`).**
      - The Multi-WAN mode descriptions and the policy routing description moved
        into an `(i)` tooltip beside their label (`.u-help-trigger` + `data-tip`,
        the set.css/devices.js pattern); the visible help text is gone.
      - Load balance: the percent inputs must add up to 100. Otherwise a red
        `role=alert` line under the table shows "…must add up to 100% (currently
        N%)" and Save stays disabled until corrected.
      - Dashboard: the Multi-WAN console card is removed. The console card gains
        active-WAN tabs (mwan3, ≥2 enabled WANs); the selected tab drives the
        ISP row, IPv4/IPv6, status chips and the throughput row (per-WAN rates
        from the WAN device counters, polled with the 5 s health poll), while
        data usage, sparkline, latency bar and speed test stay on the uplink tab.
      - Internet: the gateway ports get a tile row (green active / blue WAN /
        grey disconnected, uplink outlined) with an Active/WAN/Disconnected/
        ^Uplink legend; the table's Connection cell names the provider on WAN
        ports; tile tooltips no longer repeat the WAN name.
      - Verified on the lab router (r45 + dummy0 `wanb` + mwan3, then restored):
        tip present and old help gone; warn shown + Save disabled at 150%, hidden
        + enabled at 100%; tabs WAN/WANB with the WANB tab showing its address,
        status and rate (sparkline/latency hidden); tiles + legend; zero console
        errors; lab configs md5-identical to the baseline, 192 packages, dummy0
        and mwan3 gone. Installed r45 on the main router (configs md5-identical;
        read-only: tabs WAN/WANB, WANB tab values, tiles/legend, both tips, no
        overflow at 1280/390, zero console/network errors).
      - Skipped: the weight guard and tab switching were not exercised on the
        main router (read-only); release `v25.12-2026-12-19` still holds older apks.
    - **r46 Multi-WAN card back, console-card picker, popover help
      (2026-12-20, commit `d15f05d`).**
      - The r45 WAN tabs are reverted: the console card describes the uplink
        only again and the Multi-WAN card returns (Mode, one row per enabled
        WAN with Online/Primary/Active chips, Policy routing, Manage link).
        The `[object HTMLSpanElement]` garbage and the wrong WANB IPv6 were
        tab-code bugs and are gone with them.
      - "Dashboard Cards" opens a picker beside "Dashboard Widgets": show/hide
        and reorder (grip arrow keys) for the console-column cards (Internet,
        Router health, Multi-WAN, Default WiFi Speeds, Traffic prioritization),
        stored in `cortex.dash.cards` with Restore Default.
      - The Multi-WAN mode and policy routing descriptions open as popovers
        from an `(i)` trigger (`popovertarget` + `.u-fhelp[popover]`, the
        set.Form pattern), so nothing clips them; the `data-tip` bubble did.
      - Gateway-port tiles lose the Uplink legend entry and its outline ring.
      - **mwan3 per-target latency is not usable** on these routers: `ubus call
        mwan3 status` reports `latency: 0` for every up target and mwan3track
        writes no `LATENCY_*` files, so the Internet table's Latency column
        stays cortex-latency for the uplink row and `-` elsewhere (the planned
        mwan3-sourced column was not implementable). Upstream has no multi-WAN
        dashboard detail at all, so none of the tab issues were inherited.
      - Verified on the lab (r46 + dummy0 `wanb` + mwan3, then restored:
        configs md5-identical, 192 packages): card rows Mode/WAN/WANB + link,
        no tabs; picker hides/reorders Router health and Restore Default works;
        popover opens uncut (342-694 px inside a 1265 px viewport); tiles
        without ring, legend without Uplink; latency column unchanged; zero
        console errors. Installed r46 on the main router (configs md5-identical;
        read-only: card rows `Mode Failover / WAN Online Primary Active / WANB
        Online / Policy routing Running`, both popovers uncut, tiles/legend,
        no overflow at 1280/390, zero console/network errors).
      - Skipped: the picker and popovers were not exercised on the main router
        beyond rendering; release still holds older apks.
    - **r47 chip alignment (2026-12-20, commit `7db3906`).** The Multi-WAN
      card's value column right-aligns its text (`.u-kv > :last-child`), but the
      chip group stretched and sat left inside it; `.u-mw-v` now justifies
      flex-end, so Mode / WAN / WANB / Policy routing all end at the same right
      edge (measured 350 px inside a 363 px card on the main router, r47
      installed, configs md5-identical, no overflow, zero console errors).
    - **r48 picker UX (2026-12-20, commit `2602b7a`).** The Dashboard Cards
      picker now matches the widgets drawer: no grips until **Reorder** is
      pressed, then rows drag with the pointer (or arrow keys) and **Done**
      leaves the mode; Restore Default resets. Cards that cannot render here
      are left out of the list (Multi-WAN without mwan3, WiFi speeds without
      radios, Traffic prioritization without Smart Queues). Verified on the
      lab (list Internet/Router health/WiFi only; drag reorders; Done and
      Restore Default work) and on the main router (list without Traffic
      Prioritization; drag reorders; restored afterwards; zero console errors).
    - **Not exercised:** real per-flow load-balance distribution or failover
      under live traffic on a real second uplink (dummy WANB has no gateway;
      config/status/UI verified only); strict-enforcement traffic drop;
      pbr domain matching with dnsmasq; IPv6-only WANs.

32. **Latency availability math, no time suffix (2026-12-20, commit `ba78bb5`,
    luci-app-cortex r50, cortex-latency r6).** The Internet card's percentage
    was an unweighted mean of rounded 5-minute loss percentages, so probe-count
    changes/partial buckets skewed it and null loss counted as zero loss. Its
    covered-time suffix came from bucket timestamps (`max - min + 300`), which
    wall-clock steps after boot inflated past system uptime. `series()` points
    are now `[t, avg, min, max, loss%, sent, lost]` (`latency.uc`), and
    `dashboard.js` picks the best target per bucket by exact `lost/sent` and
    sums `sent`/`lost` for both the card and per-target panel availability
    (zero-probe points skipped). The card and ISP panel show only
    percentages (no suffix/range labels); the card tooltip is time-agnostic
    ("last 24 hours or since the last reboot"). Verified: `cortex-latency`
    ucode tests 155 passed / 0 failed on 2026.07.09, JS syntax + uptime math
    assertions; built r50/r6 apks installed on the 25.12.6 VM — dashboard card
    showed the ISP and `100.00%` with no `· ...` suffix, latency strip showed 3
    targets, ISP panel showed `Internet Uptime` / `Availability` without range
    labels, only the pre-existing `/cgi-bin/cgi-exec` 404 in console.
    Installed on the main router 2026-12-20 (r5→r6, r49→r50 in one apk
    transaction; configs md5 identical, ping OK, routes unchanged, uptime
    continuous): read-only check showed the Internet card row with the ISP and
    `100.00%` with the time-agnostic tooltip, no suffix, ISP panel
    `Internet Uptime` / `Availability`
    values without range labels, 390 px no overflow, zero console/network
    errors. Skipped: lab router check (SSH unreachable while Ethernet is
    disconnected). Release manifest still points at the prior published assets
    until republished.

33. **Per-WAN latency + mwan3 ISP lookup (2026-12-20, branch
    `feat/per-wan-latency-isp`, cortex-common r4, cortex-latency r7,
    luci-app-cortex r53).** When mwan3 is configured, `cortex-latency` probes
    each active WAN's targets through `mwan3 use <iface>` (short-lived `once`
    workers, per-WAN state/history under `/tmp/cortex-latency/hist-wan/<wan>/`)
    and `cortex.latency status` exposes `wans`; `history` takes an optional
    `wan`. The dashboard latency drawer gains a WAN selector (multi-WAN), 24h
    history keyed by WAN, and never falls back to the default route's values
    for a failed WAN; the Internet table's Latency column prefers per-WAN
    probes. `cortex.isp wans` looks up other WANs via `mwan3 use <iface> curl`
    (cache `isp-mwan3-<iface>.json`); without mwan3 both paths stay on the
    default route/device path. Two gotchas fixed: (1) an rpcd ucode plugin
    (`cortex-isp.uc`) cannot call the mwan3 ubus object because mwan3 is hosted
    by the same rpcd - it deadlocks until timeout and fell back to the device
    lookup. Build groups from UCI (`mwan.groups()`) and rely on
    `network.interface dump` for `up` instead. (2) `rpc.declare` with
    `expect: { wans: {} }` unwraps to the inner map, so assign the reply
    directly (`this.ispW = w`). Verified 2026-12-20: host tests (common 52/0,
    latency 183/0, fake-mwan3 `run.sh`), `check-ucode.sh` compiles, JS syntax;
    built and installed on the main router (config md5s unchanged, rpcd
    reloaded, ping/routes OK): `cortex.isp wans` returns Jio AS55836 for wanb
    while the primary stays Airtel, `cortex.latency status` shows wan and wanb
    with targets and history; dashboard WAN selector `WAN (Active)`/`WANB`
    switches rows, details and 24H, Internet table shows Airtel/Jio and
    per-WAN latency, 1280/390 px no overflow, zero console/network errors.
    Skipped: lab router (SSH unreachable), a mwan3-less router (fake-mwan3 and
    host tests only), and apply/save on the production router. Release manifest
    not republished.

34. **WAN tabs, per-WAN uptime %, per-WAN speedtest (2026-12-20, commits
    `fa03258`/`99b5e6d`/`fc035ca`, luci-app-cortex r56, cortex-speedtest r7).**
    - **Uptime % regression fixed:** r53's `cortex.latency history` gained a
      string `wan` argument, but the dashboard/SLA callers passed `wan: null`;
      ubus rejects `null` for a string arg (`Invalid argument`), so `uptime()`,
      the SLA Availability and the 24h overlay all came back empty. `latency.js`
      now sends `''` for the default route (`callHistory(..., wan || '')`, and
      `loadHist` passes the WAN string directly). No daemon/rpcd change.
    - **WAN tabs restored** (r45's, correctly): shown only when mwan3 has >=2
      enabled connections. The selected tab drives the console card's ISP,
      IPv4/IPv6, status chips, per-WAN live rate, uptime % and the latency
      strip/SLA panel. Two r46 bugs fixed: the ISP reply is unwrapped by
      `expect` (`this.ispW = w`, not `w.wans`), and a non-uplink WAN's IPv6 uses
      only its own interface/companion (`wanIp6`), never the uplink's
      delegated-prefix address. The Multi-WAN card stays alongside the tabs.
      Monthly Data Usage moved under System Uptime as a whole-router figure.
      `cortex/latency.js` gains `selectWan()` (the tabs drive the widget) and
      `activeWan()` keeps an explicitly chosen WAN even when its probe failed.
    - **Per-WAN speedtest:** `cortex.speedtest start { wan }` and
      `cortex-speedtest start/run --wan <iface>` run the test under
      `mwan3 use <iface>`; the result and history carry `wan`. rpcd validates the
      name (`cortex.mwan3 valid_iface`), that mwan3 is installed and that the
      interface exists in mwan3 config; without mwan3 the argument is refused and
      the default-route path is unchanged. The dashboard speedtest widget passes
      the selected tab's WAN.
    - **Gotcha (verified):** under `mwan3 use <wan>` the sockets are bound to the
      WAN (device/source/fw mark) but `ip route get` still answers from the main
      table, so a WAN test's recorded `iface`/`gateway`/`src` name the default
      route, not the WAN. The result is therefore labelled in the UI with the WAN's
      ISP instead (r56): the speedtest widget's `wanTag()` uses the dashboard's
      `ispOf()` (uplink ISP from `cortex.isp status`, other WANs from the
      `cortex.isp wans` map), so the button tooltip and the running-test line read
      e.g. "… ↓ 47.4 ↑ 47.8 Mbps · Jio". `wan` stays the authoritative tag.
    - **r56 UI fixes (verified):** the WANB throughput row rendered
      "[object HTMLSpanElement]" because `rateText()`'s child array was wrapped in
      another array before `E()`; `rateText()` now returns a flat array passed
      straight to `E` (and `pollWanRates` fills it the same way). The non-uplink WAN
      row drops the always-on "Online" chip and Primary/Active (the Multi-WAN card
      has them); a warning chip shows only when the WAN is not connected. The
      latency strip no longer prefixes the WAN name (the tabs say which WAN).
    - Verified on the main router (r56/r7 installed, config md5s unchanged, ping
      OK, uptime continuous): dashboard tabs WAN/WANB; WAN tab shows the primary
      ISP with `100.00%`; WANB tab shows the secondary ISP, `100.00%` (no Online
      chip), its own IPv4 and `-` IPv6 (no fallback), a real per-WAN rate (no DOM
      garbage) and the latency strip without a WAN name; Monthly Data Usage sits
      under System Uptime and is identical on both tabs; the speedtest tooltip is
      labelled with the WAN's ISP; 1280/390 px no overflow; zero console/network
      errors. A speedtest on WANB completed (~47 down / ~47 up Mbit/s,
      `wan: "wanb"` in status and history). Host tests: common 52/0, latency 183/0,
      speedtest 95/1 (the one failure is the pre-existing stale "kernel package
      ships KMOD" assertion, unrelated). Release manifest not republished.
    - **Real egress per WAN + per-WAN result, ISP label reverted (2026-12-20,
      commits `3e677d3`/`4a64e07`, luci-app-cortex r57, cortex-speedtest r9).**
      - The ISP labelling of the speed-test result (r56's `wanTag`/`ispOf`/
        `ispNameOf`) was reverted at the user's request. Instead the widget keeps
        the last 50 history records and shows the selected WAN tab's own last
        result (`lastRec()` filters by `wan`; no selection → overall newest);
        a tab click calls `speed.setWan()`, and the dashboard also calls it when
        tabs render. `wan=null` records (scheduled/default-route) only surface
        on a router without tabs.
      - A WAN test now records that WAN's own egress: `wan_egress(wan)` reads
        netifd (`ubus call network.interface.<wan> status` → `l3_device`,
        `ipv4-address[0]`, the default `route` nexthop) because `ip route get`
        answers from the main table and named the primary WAN for a wanb test;
        it returns null for an unknown/absent interface and `cmd_run` falls back
        to `route(peer)`.
      - **Gotcha (verified): ucode has no `Array.prototype.filter`** (or `.map`
        etc. as methods) — `[1,2,3].filter(...)` throws "left-hand side is not a
        function"; the codebase uses the global `map`/`filter` functions and
        `for...in` loops. The first r8 build used `.filter` and crashed every
        `--wan` worker ("the test process stopped unexpectedly"); fixed with a
        loop.
      - **Test-suite fix:** the stale "kernel package ships KMOD" assertion
        (the KernelPackage was dropped earlier, the assertion kept) made test.uc
        exit 1, and `run.sh`'s `set -ef` aborted before the CLI section — the
        end-to-end CLI runs never executed. Dropped the assertion and the dead
        `$(eval $(call KernelPackage,...))` Makefile line; added a `--wan`
        regression guard (t3: no ubus on the host → falls back to the route
        lookup, records the WAN). Suite now runs whole: 95/0 plus the CLI runs.
      - Verified on the main router (r57/r9, config md5s unchanged, ping OK,
        uptime continuous): a WANB speedtest completed and recorded that WAN's
        own egress — its netifd device, source address and gateway (before the
        fix the same test recorded the primary WAN's path). The Settings ›
        Internet history Path column shows the WAN's device and gateway, and
        the info line "last time out through …" matches; older pre-fix rows
        keep their recorded path. Dashboard tooltip per tab: WAN shows WAN's
        own last test (~1 h ago), WANB shows WANB's last (minutes ago); the
        two differ, no ISP name, no DOM garbage; 1280/390 px no overflow; zero
        console/network errors. Release manifest not republished.
    - **Lab-router install + two bug fixes (2026-12-20, commits `fcb7cd5`/`78f094e`,
      luci-app-cortex r58/r59).** The lab router (25.12.6, aarch64, ucode
      2026.07.09, **no mwan3**) was on app r49 / speedtest r6 / latency r5 /
      common r2; upgraded to r59 / r9 / r7 / r4 (theme r11, clientid r8, chanai
      r5 already matched). Config md5s unchanged, 192 packages, all cortex
      modules + rpcd objects compile, 9 ubus objects, services run.
      - **Speed test never started without mwan3 (r58, verified).** With no
        mwan3 the dashboard has no WAN selection, so the widget called
        `cortex.speedtest start` with `wan: null` — ubus rejects null for the
        declared string arg ("Invalid argument"), the test never started, and the
        button sat at "Starting…" (or, once the poll picked up the previous done
        status, showed the old result as the running test). Prod never showed it
        because `wanSel` is always a tab name there. Fix: send `''` (rpcd already
        treats an empty wan as "no WAN") — the same fix the latency history call
        got. Lab: the button now runs a full test and the tooltip shows the new
        result; zero console errors.
      - **Dashboard poll threw every tick (r59, verified).** `render()` named its
        fifth argument `chanai`, shadowing the `'require cortex.chanai as
        chanai'` binding for the whole render body, so the 30 s data poll called
        `.status()` on the chanai *status data object* instead of the module —
        "chanai.status is not a function" on every tick, on routers where
        Channel AI is installed and the channels widget is in the layout (the lab;
        prod's condition was false, so it never threw). Renamed the argument to
        `chanaiSt`; the poll refreshes the snapshot again. Lab: zero exceptions
        past the 30 s tick, console card renders, no overflow. Release manifest
        not republished.
      - **Main router upgraded r57→r59 (2026-12-20, read-only check).** Config
        md5s unchanged, both WAN routes and the default route intact, uptime
        continuous (no reboot). Dashboard WAN/WANB tabs and the per-WAN speed-test
        tooltip still work (the two tabs show different last results, no ISP
        label), Internet page shows the Multi-WAN and Speed Test boxes, 1280/390 px
        no overflow, zero console/network errors.

## 5. Hardware vs generic split (app) — strip executed 2026-12-18

Established by tracing every `rpc.declare` object and device keyword across all
50 app JS files. Everything in "Drop" below is now deleted or stripped; the
remaining code depends only on the generic modules in "Keep".

**Drop — G-2425G / EcoNet bound**

| Files | Why |
|---|---|
| `cortex/hw.js`, `rpcd/ucode/cortex-hw.uc` | `ri` factory record, `/proc/mtd`, PPE switch files, FXS driver paths |
| `cortex/slot.js` | `g2425g.slot` — slot A/B install |
| `cortex/voice.js`, `sipua.js`, `set/phone.js`, `webphone.js` | FXS/SIP, voice firmware from the stock slot |
| GPON branches in `internet`, `management`, `setup`, `topology`, `devices` | `cortex.gpon`, laser calibration |
| PPE/offload cards in `dashboard`, `internet`, `setup` | EN7528 hardware NAT |
| `cortex-update`'s asset contract | `ASSET`/`SUMS` pinned to the firmware's release names |

**Keep — generic**

`dashboard`, `topology`, `devices`, `clients`, `ports`, `insights`, `logs`,
`setup` (generalised), and Settings: Overview, WiFi, Networks, Internet, VPN,
CyberSecure, Policy Engine (zones/objects/table/routing), Updates, Management.
Shared: `ui.js`, `set.js`, `data.js`, `chart.js`, `dashw.js`, `fw.js`, `vlan.js`,
`vlanui.js`, `radio.js`, `tzcountry.js`, `brand.js`, `wg.js`, `wanform.js`.
`insights` stays — it is gated on `/usr/sbin/nlbw`, and nlbwmon is a real
OpenWrt package.

## 6. Work plan

- [x] 1. Stand up the feed in this directory; keep `LICENSE`, `NOTICE`, credits
      — done 2026-12-10, vendored at `431b5fb`, committed, LF enforced
- [ ] 2. De-brand the theme (neutral logo/favicon, drop the three Nokia assets)
- [ ] 3. Generic rail — stock LuCI categories when no Cortex view exists
- [x] 4. Cut the hardware layer (section 5) — done 2026-12-18 (commit `e523802`), verified on the 25.12.6 VM
- [x] 5. Cut the optional pages and their integrations — done 2026-12-10.
      Deleted `cortex/tailscale.js`, `cortex/awg.js`, `view/cortex/set/chanai.js`,
      `set/storage.js`, `set/tailscale-page.js`, `set/awg-page.js`; removed the
      four `menu.d` entries; stripped the integrations from `wifi.js`, `radio.js`,
      `dashboard.js`, `dashw.js`, `devices.js`, `setup.js`, `cortex-setup.uc`
      and `cortex-report.uc`. `cortex/chanai.js` became `cortex/phy.js`.
      `PKG_RELEASE` 16 → 17.
- [x] 6. Restore `cortex-chanai` and remove `cortex-update` / `cortex-report`
      — done 2026-12-18 (commit `398e6ce`). `luci-app-cortex` r21,
      `cortex-chanai` r3; all 7 packages built and verified on the 25.12.6 VM.
- [ ] 7. Add `po/templates`
- [ ] 8. CI: build `all`-arch ipks against a dated snapshot, tag the release with
      the LuCI commit
- [ ] 9. Verify on a real router (section 7)

## 7. Test router

The production router. Login credentials live in `.local/router.md`, which is git-ignored.
**Never copy them into a tracked file, a commit, a log or a screenshot.**

**Hard rules — this is a production router:**

- Read-only. Fetch pages over HTTP, read `ubus`/`uci` status, take screenshots.
- **Never** apply, save, commit or reboot. Never `sysupgrade`, never install or
  remove a package, never restart a service, never change Wi-Fi or WAN.
- Do not disturb the network or the internet.
- Before any write operation, stop and ask.

**Lab router (`192.168.1.1`) exception:** it may be modified temporarily for
verification; `10.0.0.1` stays strictly read-only. Never cut the lab router's
WAN or default route without an independent internet path (e.g. the laptop's
own Wi-Fi) and a timed auto-restore watchdog already running (e.g.
`(sleep 180; ifup wan) </dev/null >/dev/null 2>&1 &`); confirm the watchdog
exists before writing. Restore/clean up temporary config and confirm WAN and
laptop internet afterward. Note the laptop prefers `Ethernet 2` (the lab link)
over Wi-Fi by metric, so check the host default route as well as the router.

Testing the theme itself needs a router running our build, which this one is not.
Use it for **reference only**: how stock LuCI pages and third-party packages
look, and for capturing the baseline the theme must match.

## 8. Conventions

- Branches: `ui/<topic>`, `fix/<topic>`, `feat/<topic>`, `perf/<topic>`.
  One pull request per coherent topic; never push to `main`.
- Commit subject: short, plain English. Body says what changed and why.
- Any change to shipped files bumps that package's `PKG_RELEASE`.
- Data hygiene — this repo is public. No passwords, serials, WAN addresses,
  ISP account data or real hostnames in code, fixtures, screenshots or
  commit messages. Fixtures use `192.0.2.x`, `198.51.100.x`, `203.0.113.x`,
  `2001:db8::/32`, `example.net`.
- ucode: ES modules; no `\s \d \w` inside `[...]`; musl caps regex repeats at 255.
- Never show a raw RPC error or stack trace in the UI. Log with `console.warn`
  and show a plain sentence.

## 9. Build system (WSL2 / Debian 13)

Build host: WSL2, Debian 13 (trixie), kernel 6.18.58, 12 cores, 15 GB RAM,
954 GB free. OpenWrt lives in `~/openwrt` inside the Linux filesystem — never
build under `/mnt/c`, which is slow and not reliably case-sensitive.

`/etc/wsl.conf` has `appendWindowsPath=false`, so no `/mnt/c/...` entries reach
`$PATH`. Windows paths with spaces break OpenWrt's `make`.

Already installed: build-essential, bc, binutils-gold, bison, ccache, clang,
file, flex, g++, gawk, gcc-multilib, g++-multilib, gettext, git, libncurses-dev,
libssl-dev, python3-setuptools, rsync, swig, unzip, wget, zlib1g-dev.

**Missing, install before building:** `subversion`, `which`, `quilt`, `time`,
`cmake`, `xsltproc`, `asciidoc`. `diffutils` is present (the `diffutils`
*package* check is the wrong test — `diff` itself is there).

Notes:

- Debian 13 names the ncurses package `libncurses-dev`, not `libncurses5-dev`.
- `gcc -m32` works even though `dpkg --print-foreign-architectures` is empty,
  because `gcc-multilib`/`g++-multilib` pull in the 32-bit libraries. So
  `--add-architecture i386` is not required for cross builds.
- Host GCC is 14.2. Known OpenWrt issue #15692: `tools/tar` failed to build
  with GCC 14 on snapshot. ImmortalWrt ships a trixie build script that pins
  GCC 14 and pulls LLVM 21 from backports, so trixie is workable with care.
- **Our packages are `PKGARCH:=all`.** An ipk built for any target is
  architecture-independent, so a fast `x86_64` config produces the same ipks
  as the MIPS target. Only the kernel modules we dropped are arch-specific.

### Registering this repo as a feed

Use `src-link`, **not** `src-git`. `src-git` clones a URL; a local directory
with no git remote silently produces an empty feed and then
`No rule to make target 'package/luci-theme-cortex/compile'`. Confirmed by
testing on 2026-12-10.

```
src-link cortex $HOME/cortex-feed
./scripts/feeds update cortex && ./scripts/feeds install -a -p cortex
```

Copy the packages into the Linux filesystem first (`~/cortex-feed`). Building
under `/mnt/d` works but is slow.

### Verified on 2026-12-10

- OpenWrt 24.10 cloned, `./scripts/feeds update -a && install -a` completed,
  **every prerequisite check passed** on Debian 13.
- `make defconfig` wrote `.config` and `target/linux/prereq` passed.
- With `src-link`, **all eight Cortex packages were recognised** and installed
  into the feed index.
- **Host compilation works under GCC 14.2**: luci-base's `po2lmo`, `jsmin` and
  `lemon` all built. The GCC 14 risk did not materialise for host tools.
- **A package compile alone is not enough.** `luci-base` is a target package
  (it builds `core.so`), so `make package/luci-theme-cortex/compile` drags in
  `package/libs/toolchain`, which fails until the cross toolchain exists:
  `cp: cannot stat '.../toolchain-x86_64_gcc-13.3.0_musl/lib/ld-musl-*.so*'`.
  Run `make toolchain/install` first. That is the slow part, not a Debian 13
  problem.
- `make defconfig` warns `recursive dependency detected! symbol
  PACKAGE_openappid depends on PACKAGE_openappid` — a known upstream kconfig
  quirk in the packages feed, not ours, and it still writes `.config`.
- **Debian 13 dependencies installed** (401 packages, 1.8 GB): subversion,
  which, quilt, time, cmake, xsltproc, asciidoc, plus their dependencies
  (texlive, docbook, ruby, java, fonts). The asciidoc/xsltproc chain pulled in
  the full texlive stack, which is heavy but harmless.
- **Cross toolchain building now** (`make toolchain/install -j12`). This builds
  the x86_64 musl cross-compilers, libc, and all the build root's own tools.
  Expected 20-40 minutes. After that, `make package/luci-theme-cortex/compile`
  should produce the ipk.
- **Do not run the build as root.** OpenWrt's configure scripts refuse:
  `configure: error: you should not run configure as root (set
  FORCE_UNSAFE_CONFIGURE=1 in environment to bypass this check)`. This hit
  `tools/tar` first. The fix is passwordless sudo for the build user
  (`spark ALL=(ALL) NOPASSWD:ALL` in `/etc/sudoers.d/`), not running as root.
  Confirmed 2026-12-10: the first attempt as root failed on tar; retrying as
  `spark` with passwordless sudo configured is the correct path.
- **Clean root-owned artifacts before switching users.** The first root attempt
  left files in `staging_dir/host/include/` that `spark` couldn't overwrite.
  Fix: `rm -rf staging_dir build_dir && chown -R spark:spark /home/spark/openwrt`.
- **Cross toolchain built successfully** on Debian 13 with GCC 14.2. All 50+
  tools compiled: binutils, gcc initial, musl, gcc final, cmake, ninja, meson,
  autoconf, automake, libtool, flex, bison, bc, and the rest. No GCC 14 issues
  materialised. The host is fully working.
- **First ipk built:** `luci-theme-cortex_1.0.0-r3_all.ipk` in
  `bin/packages/x86_64/cortex/`. The theme compiles, the ucode templates are
  processed, and the ipk is packaged. The build system is confirmed working.
- **`cortex-speedtest` Makefile fixed.** It had both a `KernelPackage` (the
  optional `.ko`) and a `Package` (the all-arch userspace service). The
  `Build/Compile` step ran `$(KERNEL_MAKE)`, which failed because the Linux
  kernel headers weren't built. Fix: removed the `KernelPackage` definition
  and the `kernel.mk` include, and made `Build/Compile` a no-op. The kmod is
  optional and not shipped; the client falls back to userspace without it.
- **All 8 packages built** (against 24.10): complete set in
  `bin/packages/x86_64/cortex/`. All `all`-arch. Build host confirmed.
- **24.10 packages are the wrong format for the router.** The production
  router runs 25.12.6 (`apk`, v2/v3 packages); 24.10 produces opkg/ipk, which
  `apk add` rejects with "v2 package format error". Builds must target 25.12
  (stable) + snapshot. CI workflow still pins 24.10 — must be re-pinned.
- **25.12 build blocker — FIXED:** `tools/elfutils` (host build) fails under
  Debian 13's GCC 14.2 with gnulib `#if with no expression`. Fix that WORKS:
  `CC=gcc-13 CXX=g++-13 make toolchain/install` (gcc-13 from trixie). Full 25.12
  toolchain built, EXIT 0. No Docker fallback needed.
- **Snapshot build blocker:** `sane-backends` group-id collides with
  `hardware-support` (upstream kconfig quirk). Fix: refresh packages feed or
  drop the offending dir.
- **25.12 output is `.apk`** (via `apk mkpkg`), not `.ipk`. The `.ipk` in
  `bin/packages/x86_64/cortex/` are stale 24.10 leftovers — clean `bin/` before
  release or they'll ship the wrong format.
- **25.12 `lucihttp` build was transient** — it failed once, then built clean on
  retry. Theme built with `-i` for the VM test (VM already has luci-base).
- **After adding or restoring a package in the feed, rerun `make defconfig`.**
  `./scripts/feeds install -a -p cortex` alone leaves new symbols out of
  `.config` and `make package/cortex-chanai/compile` silently does nothing
  (exit 0, no apk). Confirmed 2026-12-18.
- **Current set is 7 `all`-arch packages** (see §3). `cortex-chanai` r3
  depends on `ucode-mod-nl80211` (plus `cortex-speedtest`, `cortex-common`),
  which the VM pulls from its package feed; an offline router needs that
  module in its firmware or feed.
- **VM install loop VERIFIED end-to-end (2026-12-18):** all 8 `.apk` install on
  the 25.12.6 VM via `apk add --allow-untrusted`; rpcd ucode objects + theme
  assets present; `cascade.css` serves HTTP 200. `scp` to the VM needs `-O`
  (dropbear has no sftp-server). Install order matters: theme before app.
- View the VM LuCI in a browser at `http://localhost:8080` (WSL forwards it);
  log in as root.
- **Test VMs RUNNING (verified 2026-12-18):** QEMU/KVM in WSL2. Two VMs:
  - **25.12.6** (`vm-work/2512/ow2512.img`): SSH host 2222, HTTP 8080. Exact
    twin of production: kernel 6.12.112, apk-tools 3.0.5, LuCI present.
  - **snapshot** (`vm-work/snap/owsnap.img`): SSH host 2223, HTTP 8081.
    SNAPSHOT r39479, apk-tools 3.0.10. LuCI NOT bundled (install if needed).
  - Both: lan DHCP (SLIRP), SSH key auth via
    a local key. The default image lan is static
    a static address — I injected a DHCP lan config into p2 offline so hostfwd works.
  - Launch: `launch-vm.sh <gz> <workdir> <sshport> <httpport> <name>`.
  - Next: build cortex pkgs against 25.12 (apk format) and install on the VM.
    Blocker: 25.12 `tools/elfutils` host build fails under GCC 14.2; try gcc-13,
    fallback bookworm Docker.

## 10. Known risks

- **Snapshot moves.** A prebuilt ipk can break when LuCI changes. Releases must
  be dated and pinned.
- `quietApply` in `menu-cortex.js` matches luci.js status strings by exact text.
  A LuCI wording change silently disables the toast; it falls back to LuCI's own
  dialog, so this degrades rather than breaks.
- **The rail is design work, not porting.** The frame was built around eight
  Cortex views; making it correct on a stock router is the largest unknown.
- **Channel AI was only verified on the radio-less 25.12.6 VM.** Modules
  compile, the daemon runs, `cortex.chanai` answers and the page/route serve;
  channel scanning and CSA switches have not been exercised on hardware.
- The hardware/generic split came from static tracing. A view may still carry a
  hidden hardware assumption that only shows on a real router.
- ~222 KB installed / ~120 KB ipk. Fine on 8 MB+, tight on 4 MB.