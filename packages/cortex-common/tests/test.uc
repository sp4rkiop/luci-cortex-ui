// Host-side tests for cortex.common: seed and spread (golden values equal
// to what cortex-speedtest and cortex-update computed before the move),
// HH:MM parsing, the crontab merge and the locked crontab writer.
'use strict';

import * as fs from 'fs';
import * as common from 'cortex.common';
import * as mwan3 from 'cortex.mwan3';

let pass = 0, fail = 0;

function ok(c, what) {
	if (c) pass++;
	else { fail++; warn(`FAIL ${what}\n`); }
}

function eq(a, b, what) {
	ok(sprintf('%J', a) == sprintf('%J', b), `${what}: got ${sprintf('%J', a)}, want ${sprintf('%J', b)}`);
}

const tmp = getenv('T');

/* router_seed over a fixture /sys/class/net */
const nd = `${tmp}/net`;
fs.mkdir(nd);
eq(common.router_seed(nd), null, 'seed: no interfaces');
for (let d in [ 'eth0', 'br-lan', 'lan1' ]) fs.mkdir(`${nd}/${d}`);
fs.writefile(`${nd}/eth0/address`, '00:00:00:00:00:00\n');
fs.writefile(`${nd}/br-lan/address`, '\n');
fs.writefile(`${nd}/lan1/address`, '02:00:5e:00:53:01\n');
eq(common.router_seed(nd), '02:00:5e:00:53:01', 'seed: zero and empty MACs skipped');
fs.writefile(`${nd}/eth0/address`, '00:11:22:33:44:55\n');
eq(common.router_seed(nd), '00:11:22:33:44:55', 'seed: eth0 first');

/* spread: golden values of the old speedtest.uc / update.uc bodies */
eq(common.spread('00:11:22:33:44:55', 15), 11, 'spread 15, seed 1');
eq(common.spread('00:11:22:33:44:55', 60), 11, 'spread 60, seed 1');
eq(common.spread('02:00:5e:00:53:01', 15), 3, 'spread 15, seed 2');
eq(common.spread('02:00:5e:00:53:01', 60), 18, 'spread 60, seed 2');
eq(common.spread('update-02:00:5e:00:53:01', 15), 10, 'spread 15, update salt');
eq(common.spread('', 15), 11, 'spread 15, empty seed');
eq(common.spread(null, 60), 41, 'spread 60, null seed');

/* parse_time */
eq(common.parse_time('3:00'), [ 3, 0 ], 'time: one-digit hour');
eq(common.parse_time('03:00'), [ 3, 0 ], 'time: two-digit hour');
eq(common.parse_time('23:59'), [ 23, 59 ], 'time: last minute');
eq(common.parse_time('24:00'), null, 'time: 24:00 refused');
eq(common.parse_time('12:60'), null, 'time: minute 60 refused');
eq(common.parse_time('3:0'), null, 'time: one-digit minute refused');
eq(common.parse_time(null), null, 'time: null');

/* crontab_merge */
const T = '# cortex-x';
const m1 = common.crontab_merge('1 2 * * * a\n5 3 * * * old # cortex-x\n', `L ${T}`, T);
eq(m1, `1 2 * * * a\nL ${T}\n`, 'merge: replace');
eq(common.crontab_merge(m1, `L ${T}`, T), m1, 'merge: idempotent');
eq(common.crontab_merge('5 3 * * * old # cortex-x\n', null, T), '', 'merge: remove');
eq(common.crontab_merge('1 2 * * * a # cortex-y\n', null, T), '1 2 * * * a # cortex-y\n', 'merge: other tags kept');
eq(common.crontab_merge(null, `L ${T}`, T), `L ${T}\n`, 'merge: empty crontab');

/* crontab_update (crontab - replaced by cat) */
const cf = `${tmp}/crontabs/root`, lk = `${tmp}/lock`, inst = `cat > ${cf}`;
fs.mkdir(`${tmp}/crontabs`);
fs.writefile(cf, '1 2 * * * other\n');
eq(common.crontab_update(`L ${T}`, T, cf, inst, lk), { changed: true, ok: true }, 'crontab: line added');
eq(fs.readfile(cf), `1 2 * * * other\nL ${T}\n`, 'crontab: other lines kept');
ok(!fs.access(lk), 'crontab: lock released');
eq(common.crontab_update(`L ${T}`, T, cf, inst, lk), { changed: false, ok: true }, 'crontab: unchanged, not rewritten');
fs.mkdir(lk);
eq(common.crontab_update(null, T, cf, inst, lk), { changed: true, ok: true }, 'crontab: removed past a held lock');
eq(fs.readfile(cf), '1 2 * * * other\n', 'crontab: line removed');
fs.rmdir(lk);
eq(common.crontab_update(`L ${T}`, T, cf, 'exit 3', lk).ok, false, 'crontab: a failing crontab is reported');

/* constants */
eq(common.CRONTAB_LOCK, '/var/lock/cortex-crontab.lock', 'the shared crontab lock');
ok(length(filter(common.PROBE_TARGETS, (a) => !(a in common.PUBLIC_RESOLVERS))) == 0, 'probe targets are public resolvers');

/* mwan3: interface groups, up/enabled and the interface carrying traffic */
eq(mwan3.valid_iface('wanb'), 'wanb', 'mwan3: valid interface');
for (let n in [ 'wan;reboot', 'wan-b', 'wanb6x12345678901', '', null ])
	eq(mwan3.valid_iface(n), null, `mwan3: refused ${sprintf('%J', n)}`);

const ifs = [
	{ name: 'wan', family: 'ipv4', enabled: '1' },
	{ name: 'wan6', family: 'ipv6', enabled: '1' },
	{ name: 'wanb', family: 'ipv4', enabled: '1' },
	{ name: 'wanb6', family: 'ipv6', enabled: '1' }
];
const mst = {
	interfaces: {
		wan: { up: true, enabled: true }, wan6: { up: true, enabled: true },
		wanb: { up: true, enabled: true }, wanb6: { up: false, enabled: false }
	},
	policies: {
		ipv4: { p: [ { interface: 'wan', percent: 100 } ] },
		ipv6: { p: [ { interface: 'wan6', percent: 100 } ] }
	}
};
const mw = mwan3.active_wans(ifs, mst);
eq(map(mw, (g) => g.name), [ 'wan', 'wanb' ], 'mwan3: companion groups');
const gu = mwan3.groups(ifs);
eq(map(gu, (g) => g.name), [ 'wan', 'wanb' ], 'mwan3: groups without live status');
eq(gu[1].members['4'].enabled && gu[1].members['6'].enabled, true, 'mwan3: groups keep enabled flags');
eq(gu[0].members['4'].iface, 'wan', 'mwan3: groups member iface');
const gd = mwan3.groups([ { name: 'wanb', family: 'ipv4', enabled: '1' }, { name: 'wanb6', family: 'ipv6', enabled: '0' } ]);
eq(gd[0].members['6'].enabled, false, 'mwan3: disabled member flagged');
eq(map(mwan3.groups([]), (g) => g.name), [], 'mwan3: no groups without sections');
eq(mw[0].active && !mw[1].active, true, 'mwan3: active policy interface');
eq(mw[0].members['4'].iface, 'wan', 'mwan3: IPv4 member');
eq(mw[0].members['6'].iface, 'wan6', 'mwan3: IPv6 member');
eq(mw[1].members['6'].up, false, 'mwan3: disabled IPv6 companion down');
eq(mwan3.member_of(mw[1], 4).iface, 'wanb', 'mwan3: member_of IPv4');
eq(mwan3.member_of(mw[1], 'ipv6'), null, 'mwan3: member_of down IPv6');
mst.interfaces.wanb6 = { up: true, enabled: true };
const mw2 = mwan3.active_wans(ifs, mst);
eq(!!mwan3.member_of(mw2[1], 6), true, 'mwan3: up IPv6 companion');
mst.policies.ipv4.p = [ { interface: 'wanb', percent: 100 } ];
eq(map(mwan3.active_wans(ifs, mst), (g) => g.active), [ false, true ], 'mwan3: failover active moved');
eq(mwan3.active_wans(ifs, null), [], 'mwan3: not running');

print(`cortex-common: ${pass} passed, ${fail} failed\n`);
exit(fail ? 1 : 0);
