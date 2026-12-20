'use strict';
'require baseclass';
'require dom';
'require uci';
'require rpc';
'require ui';
'require cortex.data as data';

/*
 * Native multi-WAN through OpenWrt's mwan3 and policy routing through pbr.
 * Both are optional stock packages: the UI appears only when their config
 * exists, and stages ordinary UCI changes applied with Save & Apply.
 *
 * mwan3: the default rule's policy (default_rule_v4 / default_rule_v6) is
 * pointed at cortex_mw, which Cortex owns and rewrites from the WAN list
 * (priority = metric, equal metrics = load balance). Other policies, rules
 * and per-interface options are left alone. pbr: the master switch and
 * policy sections mapped to one simple row each. Licensed to the public
 * under the Apache License 2.0.
 */

const callStatus = rpc.declare({ object: 'mwan3', method: 'status', expect: {} });
const callPbr = rpc.declare({ object: 'luci.pbr', method: 'getInitStatus', params: [ 'name' ], expect: { pbr: {} } });

const POLICY = 'cortex_mw';
const MEMBER = /^cx_m\d+_[46](?:_\d+)?$/;
const NAME = /^[A-Za-z0-9_]{1,15}$/;
const MODE = { failover: _('Failover'), balance: _('Load balance'), off: _('Primary only') };
const PBR_PROTO = [ [ '', _('Any') ], [ 'tcp', 'TCP' ], [ 'udp', 'UDP' ], [ 'tcp udp', _('TCP and UDP') ], [ 'icmp', 'ICMP' ] ];

let helpId = 0;

/* the (i) trigger that opens a block's description as a popover, which the
   top layer draws and nothing can clip (the set.Form help pattern) */
function infoTip(text) {
	const id = `u-help-${++helpId}`;
	const hint = E('div', { 'class': 'u-fhelp', 'id': id, 'popover': 'auto' }, [ text ]);

	return [ E('button', { 'type': 'button', 'class': 'u-help-trigger', 'popovertarget': id,
		'aria-label': _('Help') }, [ data.icon('info') ]), hint ];
}

let haveP;

/* the optional configs loaded once per page; the flags say which exist.
   network is loaded too: pages like the dashboard do not load it themselves
   and the mwan3 connection list needs it */
function have() {
	return haveP ??= data.loadOpt([ 'network', 'mwan3', 'pbr' ]).then((l) => ({ mwan3: l.indexOf('mwan3') >= 0, pbr: l.indexOf('pbr') >= 0 }));
}

const sec = (n) => uci.get('mwan3', n);
const famOf = (n) => sec(n)?.family == 'ipv6' ? 'ipv6' : 'ipv4';

function defaultRule(f) {
	const rules = uci.sections('mwan3', 'rule');
	const named = f == 'ipv6' ? 'default_rule_v6' : 'default_rule_v4';
	const dest = f == 'ipv6' ? '::/0' : '0.0.0.0/0';

	return rules.filter((r) => r['.name'] == named)[0]
		|| rules.filter((r) => r.family == f && L.toArray(r.dest_ip).indexOf(dest) >= 0)[0]
		|| rules.filter((r) => r.family == f && !r.dest_ip && !r.dest_port)[0] || null;
}

function pbrPolicies() {
	return uci.sections('pbr', 'policy').map((s) => ({
		sid: s['.name'],
		name: s.name || '',
		target: s.interface || 'ignore',
		src: data.splitList(s.src_addr).join(', '),
		sport: data.splitList(s.src_port).join(' '),
		dest: data.splitList(s.dest_addr).join(', '),
		port: data.splitList(s.dest_port).join(' '),
		proto: s.proto || '',
		enabled: s.enabled != '0'
	}));
}

function pbrState(pbrSt, present) {
	if (!present)
		return { installed: false, enabled: false, running: false, policies: [] };

	return {
		installed: true,
		enabled: uci.get('pbr', 'config', 'enabled') == '1',
		running: pbrSt?.running === true,
		policies: pbrPolicies()
	};
}

function sameWan(a, b) {
	return a == b || a == `${b}6` || a == `${b}_6`;
}

function companion(n) {
	return [ `${n}6`, `${n}_6` ].filter((x) => uci.get('network', x))[0] || null;
}

function read(st, pbrSt, h) {
	const pbr = pbrState(pbrSt, h.pbr);

	if (!h.mwan3)
		return {
			installed: false, running: false, configured: false, mode: 'off', primary: null,
			active: [], wans: [], conns: [], pbr, isActive: () => false, isPrimary: () => false
		};

	const ifs = uci.sections('mwan3', 'interface');
	const r4 = defaultRule('ipv4'), r6 = defaultRule('ipv6');
	const rule = r4 || r6;
	const pol = rule?.use_policy ? sec(rule.use_policy) : null;
	/* one member per interface (lowest metric wins), enabled interfaces only */
	const byIface = new Map();

	L.toArray(pol?.use_member).map((n) => sec(n)).filter((m) => m && sec(m.interface)).forEach((m) => {
		const cur = byIface.get(m.interface);

		if (!cur || (+m.metric || 1) < (+cur.metric || 1))
			byIface.set(m.interface, m);
	});
	const ms = [ ...byIface.values() ].filter((m) => sec(m.interface).enabled != '0');
	const live = st?.interfaces || {};
	const lp = st?.policies || {};
	const activeOf = (f, r) => {
		const arr = r ? (lp[f] || {})[r.use_policy] : null;

		return (arr || []).map((x) => x.interface).filter(Boolean);
	};
	const active = [ ...new Set([ ...activeOf('ipv4', r4), ...activeOf('ipv6', r6) ]) ];
	const pick = ms.filter((m) => famOf(m.interface) == 'ipv4');
	const use = pick.length ? pick : ms;
	const low = use.length ? Math.min(...use.map((m) => +m.metric || 1)) : 0;
	const lowMs = use.filter((m) => (+m.metric || 1) == low);
	const mode = use.length <= 1 ? 'off' : (lowMs.length > 1 ? 'balance' : 'failover');
	const primary = lowMs[0]?.interface || null;
	const wans = ifs.map((s) => {
		const l = live[s['.name']] || {};
		const m = ms.filter((x) => x.interface == s['.name'])[0];
		const enabled = s.enabled != '0';
		const up = l.up === true;
		const status = l.status || (enabled ? 'unknown' : 'disabled');

		return {
			name: s['.name'], family: s.family == 'ipv6' ? 'ipv6' : 'ipv4',
			enabled, up, online: up && [ 'offline', 'disabled', 'connecting', 'disconnecting' ].indexOf(status) < 0,
			status, tracking: l.tracking || null, targets: L.toArray(s.track_ip),
			metric: m ? +m.metric || 1 : null, weight: m ? +m.weight || 1 : null
		};
	});
	/* connections: network interfaces in mwan3, minus IPv6 companions;
	   in priority order (the primary first) */
	const conns = wans.filter((w) => !!uci.get('network', w.name)
		&& !wans.some((o) => o.name != w.name && companion(o.name) == w.name))
		.sort((a, b) => (a.metric ?? 1e9) - (b.metric ?? 1e9));
	const isActive = (n) => active.some((a) => sameWan(a, n));
	const isPrimary = (n) => !!primary && sameWan(primary, n);

	return {
		installed: true, running: !!st,
		configured: !!rule && ms.length > 0 && (rule.use_policy == POLICY || ms.length > 1),
		mode, primary, active, wans, conns, pbr, isActive, isPrimary
	};
}

function stateChip(set, w) {
	if (!w.enabled) return set.chip(_('Not used'), 'off');
	if (w.online) return set.status(true, _('Online'));
	if (w.status == 'connecting' || w.status == 'disconnecting') return set.chip(_('Connecting'), 'warn');

	return set.chip(_('Offline'), 'bad');
}

function summary(set, st) {
	const CHIP = (on, txt, cls) => on ? data.chip(txt, cls) : '';

	return [
		E('div', { 'class': 'u-kv' }, [ E('span', {}, [ _('Mode') ]), E('span', {}, [ MODE[st.mode] || st.mode ]) ]),
		...st.conns.filter((w) => w.enabled).map((w) => E('div', { 'class': 'u-kv' }, [
			E('span', {}, [ data.netLabel(w.name) ]),
			E('span', {}, [
				stateChip(set, w), ' ',
				CHIP(st.isPrimary(w.name), _('Primary'), 'info'), CHIP(!st.isPrimary(w.name) && st.isActive(w.name), _('Active'), 'ok')
			])
		])),
		st.pbr.installed ? E('div', { 'class': 'u-kv' }, [
			E('span', {}, [ _('Policy routing') ]),
			/* luci-app-pbr 1.2.2's rpcd status reports running=false on pbr 1.2.4,
			   so running is only a bonus label and never shown as a fault */
			E('span', {}, [ st.pbr.enabled ? (st.pbr.running ? _('Running') : _('Enabled')) : _('Off'),
				st.pbr.policies.length ? ` · ${_('%d policies').format(st.pbr.policies.length)}` : '' ])
		]) : ''
	];
}

function putIface(name, family, targets) {
	const cur = L.toArray(sec(name)?.track_ip);

	if (!sec(name)) uci.add('mwan3', 'interface', name);
	uci.set('mwan3', name, 'enabled', '1');
	uci.set('mwan3', name, 'family', family);
	if (cur.length != targets.length || cur.some((x, i) => x != targets[i]))
		uci.set('mwan3', name, 'track_ip', targets.length ? targets : null);
}

function memberName(i, f) {
	const base = `cx_m${i}_${f}`;
	let n = base, k = 1;

	while (sec(n) && sec(n)['.type'] != 'member') n = `${base}_${++k}`;
	return n;
}

function putRule(f, dest) {
	const r = defaultRule(f);
	const old = r?.use_policy && r.use_policy != POLICY ? r.use_policy : null;

	if (!r) {
		const n = f == 'ipv6' ? 'default_rule_v6' : 'default_rule_v4';

		if (!sec(n)) uci.add('mwan3', 'rule', n);
		uci.set('mwan3', n, 'dest_ip', dest);
		uci.set('mwan3', n, 'family', f);
		uci.set('mwan3', n, 'use_policy', POLICY);
	}
	else {
		uci.set('mwan3', r['.name'], 'use_policy', POLICY);

		/* rules sharing the old default policy (stock's tcp/443 rule) follow it */
		if (old) uci.sections('mwan3', 'rule').forEach((x) => {
			if (x['.name'] != r['.name'] && x.use_policy == old && (!x.family || x.family == f))
				uci.set('mwan3', x['.name'], 'use_policy', POLICY);
		});
	}
}

function writeMwan(v, rows) {
	const chosen = rows.filter((r) => r.on);

	if (!chosen.length)
		return _('Select at least one WAN.');
	for (const r of chosen) {
		if (!NAME.test(r.name) || (r.v6 && !NAME.test(r.v6)))
			return _('mwan3 needs interface names of up to 15 letters, digits or underscores (%s is not supported).').format(data.netLabel(r.name));
	}

	/* primary only: the selected WAN, not just the first row */
	const use = v.mode == 'off' ? [ chosen.filter((r) => r.name == v.primary)[0] || chosen[0] ] : chosen;

	/* targets: IPv4/IPv6 addresses, or nothing for no tracking */
	for (const r of use) {
		for (const [ list, name, test, fam ] of [ [ r.t4, r.name, (x) => data.IP4.test(x), 'IPv4' ], [ r.t6, r.v6, data.isIp6, 'IPv6' ] ]) {
			if (!name) continue;
			const bad = data.splitList(list).filter((x) => !test(x));

			if (bad.length) return _('Enter valid %s addresses for %s (or leave it empty).').format(fam, data.netLabel(r.name));
		}
	}

	use.forEach((r) => {
		putIface(r.name, 'ipv4', data.splitList(r.t4));
		if (r.v6) putIface(r.v6, 'ipv6', data.splitList(r.t6));
	});

	if (!sec(POLICY)) {
		uci.add('mwan3', 'policy', POLICY);
		uci.set('mwan3', POLICY, 'last_resort', 'unreachable');
	}
	const names = [];
	use.forEach((r, i) => {
		const metric = v.mode == 'balance' ? 1 : i + 1;
		const weight = v.mode == 'balance' ? Math.max(1, Math.min(1000, +r.weight || 1)) : 1;
		const add = (iface, f) => {
			const n = memberName(i, f);

			if (!sec(n)) uci.add('mwan3', 'member', n);
			uci.set('mwan3', n, 'interface', iface);
			uci.set('mwan3', n, 'metric', String(metric));
			uci.set('mwan3', n, 'weight', String(weight));
			names.push(n);
		};

		add(r.name, '4');
		if (r.v6) add(r.v6, '6');
	});
	uci.set('mwan3', POLICY, 'use_member', names);
	putRule('ipv4', '0.0.0.0/0');
	if (use.some((r) => r.v6)) putRule('ipv6', '::/0');

	/* interfaces not in the chosen policy are disabled in mwan3 */
	rows.forEach((r) => {
		if (use.indexOf(r) >= 0) return;
		if (sec(r.name)) uci.set('mwan3', r.name, 'enabled', '0');
		if (r.v6 && sec(r.v6)) uci.set('mwan3', r.v6, 'enabled', '0');
	});

	/* drop our members that are no longer used */
	uci.sections('mwan3', 'member').forEach((m) => {
		if (MEMBER.test(m['.name']) && names.indexOf(m['.name']) < 0) uci.remove('mwan3', m['.name']);
	});
	return null;
}

function writePbr(enabled, rows, removed) {
	const cfg = uci.get('pbr', 'config');

	if (!cfg) uci.add('pbr', 'pbr', 'config');
	uci.set('pbr', 'config', 'enabled', enabled ? '1' : '0');

	removed.forEach((sid) => { if (sid) uci.remove('pbr', sid); });
	rows.forEach((r) => {
		if (!r.sid) r.sid = uci.add('pbr', 'policy');
		uci.set('pbr', r.sid, 'name', r.name);
		uci.set('pbr', r.sid, 'interface', r.target);
		uci.set('pbr', r.sid, 'src_addr', data.splitList(r.src).join(' ') || null);
		uci.set('pbr', r.sid, 'dest_addr', data.splitList(r.dest).join(' ') || null);
		uci.set('pbr', r.sid, 'dest_port', data.splitList(r.port).join(' ') || null);
		uci.set('pbr', r.sid, 'proto', r.proto || null);
		uci.set('pbr', r.sid, 'enabled', r.on ? '1' : '0');
	});
}

return baseclass.extend({
	MODE: MODE,

	status() {
		return have().then((h) => {
			if (!h.mwan3 && !h.pbr) return null;
			return Promise.all([
				h.mwan3 ? L.resolveDefault(callStatus(), null) : null,
				h.pbr ? L.resolveDefault(callPbr('pbr'), null) : null
			]).then(([ st, pbrSt ]) => read(st, pbrSt, h));
		});
	},

	summary: summary,

	/* settings form for the Internet page: mode, WAN order/use/weight,
	   expandable health targets; reloadFn redraws the page after a save */
	settings(set, st, reloadFn, wanNames) {
		const rows = [];
		const seen = {};
		const addRow = (n) => {
			if (seen[n] || !n) return;
			seen[n] = true;
			const w = st.wans.filter((x) => x.name == n)[0];
			const v6 = companion(n);

			rows.push({
				name: n, on: !!w && w.metric != null && w.enabled, weight: w?.weight || 1, metric: w?.metric ?? null,
				t4: w ? w.targets.filter((x) => data.IP4.test(x)).join(', ') : '',
				t6: v6 ? (st.wans.filter((x) => x.name == v6)[0]?.targets || []).filter((x) => data.isIp6(x)).join(', ') : '',
				v6
			});
		};

		(wanNames || []).forEach(addRow);
		st.conns.forEach((w) => addRow(w.name));
		/* the policy's metric is the saved order: the WAN table's order may
		   differ, so rebuild the rows from it or a save would jump back */
		rows.sort((a, b) => (a.metric ?? 1e9) - (b.metric ?? 1e9));

		/* mwan3 weights are relative: show and edit them as a share of 100 */
		const toPct = () => {
			const on = rows.filter((r) => r.on);
			const total = on.reduce((s, r) => s + (+r.weight || 1), 0) || 1;

			on.forEach((r) => { r.weight = Math.max(1, Math.round((+r.weight || 1) / total * 100)); });
		};
		const checked = () => rows.filter((r) => r.on);

		let mode = st.mode == 'balance' ? 'balance' : st.mode == 'off' ? 'off' : 'failover';
		let primary = checked().some((r) => r.name == st.primary) ? st.primary : checked()[0]?.name ?? null;

		if (mode == 'balance') toPct();
		const msg = E('span', { 'class': 'u-ebar-msg', 'role': 'status' });
		/* load balance: the percent inputs must add up to 100 before saving */
		const warn = E('div', { 'class': 'u-ebar-msg u-bad', 'role': 'alert', 'hidden': '' });
		const modeTip = [ _('Failover: one WAN at a time in priority order; the next healthy WAN takes over if it fails.'),
			_('Load balance: new connections are shared across the selected WANs by weight (percent).'),
			_('Primary only: all traffic uses the primary WAN; no failover or balancing.') ].join(' ');
		const body = E('div', {});
		const clearMsg = () => {
			if (msg.classList.contains('u-bad')) {
				msg.className = 'u-ebar-msg';
				dom.content(msg, '');
			}
		};

		body.addEventListener('input', clearMsg);
		body.addEventListener('change', clearMsg);
		const stateText = () => {
			if (!st.running) return [ 'triangle-alert', _('mwan3 is not running. Save & Apply or start the service on the router.') ];
			const active = st.conns.filter((w) => w.enabled && st.isActive(w.name)).map((w) => data.netLabel(w.name));

			if (!st.configured) return [ 'info', _('No multi-WAN policy is active yet. Pick the WANs and a mode, then Save.') ];
			if (mode == 'balance') return [ 'info', _('New connections are shared across the selected WANs by weight; a connection stays on its WAN.') ];
			if (mode == 'off') return [ 'info', _('All traffic uses the primary WAN only. No failover or load balancing.') ];

			return [ 'circle-check', active.length
				? _('Traffic uses %s; the next healthy WAN in the list takes over if it fails.').format(active.join(', '))
				: _('Failover in priority order: the first healthy WAN carries traffic.') ];
		};

		const targets = E('div', { 'class': 'u-form' }, rows.map((r) => {
			const input = (val, label, ph, key) => E('input', { 'type': 'text', 'class': 'cbi-input-text', 'value': val,
				'style': 'width:100%', 'placeholder': ph, 'aria-label': label, 'input': (ev) => { r[key] = ev.target.value; } });

			return E('div', { 'class': 'u-frow' }, [
				E('div', { 'class': 'u-flabel' }, [ data.netLabel(r.name) ]),
				E('div', { 'class': 'u-fctl' }, [
					E('div', { 'style': 'display:grid;gap:6px' }, [
						input(r.t4, _('%s IPv4 targets').format(data.netLabel(r.name)), '1.1.1.1 8.8.8.8', 't4'),
						r.v6 ? input(r.t6, _('%s IPv6 targets').format(data.netLabel(r.name)), '2606:4700:4700::1111', 't6') : '',
						E('div', { 'class': 'u-fhelp' }, [ r.v6
							? _('IPv4 addresses, then IPv6 addresses, pinged through this WAN. Leave empty to skip the health check.')
							: _('IPv4 addresses pinged through this WAN. Leave empty to skip the health check.') ])
					])
				])
			]);
		}));

		const save = E('button', { 'type': 'button', 'class': 'btn cbi-button-action', 'click': (ev) => {
			const btn = ev.currentTarget;
			const err = writeMwan({ mode, primary }, rows);

			msg.className = 'u-ebar-msg';
			if (err) {
				dom.content(msg, err);
				msg.className = 'u-ebar-msg u-bad';
				return;
			}
			btn.disabled = true;
			uci.save().then(() => ui.changes.init()).then(() => reloadFn()).catch((e) => {
				console.warn('cortex: saving mwan3 failed', e);
				btn.disabled = false;
				dom.content(msg, _('Saving failed. Check the values and try again.'));
				msg.className = 'u-ebar-msg u-bad';
			});
		} }, [ _('Save') ]);

		/* load balance: the percent inputs must add up to 100 before saving */
		const syncWarn = () => {
			const total = rows.filter((r) => r.on).reduce((n, r) => n + (+r.weight || 1), 0);

			if (mode == 'balance' && total != 100) {
				dom.content(warn, _('The total percentage must add up to 100%% (currently %d%%).').format(total));
				warn.hidden = false;
				save.disabled = true;
			}
			else {
				warn.hidden = true;
				save.disabled = false;
			}
		};

		const draw = () => {
			const stTxt = stateText();
			const c = checked();

			syncWarn();

			/* the primary must be one of the checked WANs */
			if (mode == 'off' && !c.some((r) => r.name == primary))
				primary = c[0]?.name ?? null;
			const table = set.table([
				mode == 'failover' ? [ _('Priority'), (r) => String(rows.indexOf(r) + 1) ] : null,
				[ _('WAN'), (r) => E('strong', {}, [ data.netLabel(r.name) ]) ],
				[ _('Status'), (r) => {
					const w = st.wans.filter((x) => x.name == r.name)[0];
					const prim = mode == 'failover' ? c[0] === r : mode == 'off' ? r.name == primary : st.isPrimary(r.name);

					return E('span', { 'style': 'display:inline-flex;gap:4px;align-items:center' }, [
						!r.on ? set.chip(_('Not used'), 'off')
							: !w ? set.chip(_('Not configured'), 'off')
								: !w.enabled ? set.chip(_('Disabled'), 'warn') : stateChip(set, w),
						r.on && prim ? set.chip(_('Primary'), 'info') : '',
						r.on && !prim && st.isActive(r.name) ? set.chip(_('Active'), 'ok') : ''
					]);
				} ],
				mode == 'balance' ? [ _('Weight'), (r) => E('span', { 'class': 'u-mw-pct' }, [
					E('input', { 'type': 'number', 'min': 1, 'max': 100, 'class': 'cbi-input-text', 'style': 'width:5em',
						'value': r.weight, 'aria-label': _('Weight for %s (percent)').format(data.netLabel(r.name)),
						'input': (ev) => { r.weight = Math.max(1, Math.min(100, +ev.target.value || 1)); syncWarn(); } }),
					'%'
				]) ] : null,
				[ _('Use'), (r) => {
					const chk = E('input', { 'type': 'checkbox', 'class': 'u-toggle', 'role': 'switch', 'checked': r.on ? '' : null,
						'aria-label': _('Use %s').format(data.netLabel(r.name)),
						'change': (ev) => { r.on = ev.target.checked; draw(); } });

					return chk;
				} ],
				mode == 'failover' ? [ '', (r) => {
					const i = rows.indexOf(r);
					const up = E('button', { 'type': 'button', 'class': 'btn cbi-button', 'title': _('Higher priority'), 'disabled': i == 0 ? '' : null,
						'click': () => { rows.splice(i - 1, 0, rows.splice(i, 1)[0]); draw(); } }, [ data.icon('arrow-up') ]);
					const dn = E('button', { 'type': 'button', 'class': 'btn cbi-button', 'title': _('Lower priority'), 'disabled': i == rows.length - 1 ? '' : null,
						'click': () => { rows.splice(i + 1, 0, rows.splice(i, 1)[0]); draw(); } }, [ data.icon('arrow-down') ]);

					return E('span', { 'style': 'display:inline-flex;gap:4px;white-space:nowrap' }, [ up, dn ]);
				} ] : null
			].filter(Boolean), rows, null, _('No WAN is available yet. Create an Internet connection first.'));

			const sel = E('select', { 'class': 'cbi-input-select', 'aria-label': _('Multi-WAN mode'),
				'change': (ev) => { mode = ev.target.value; if (mode == 'balance') toPct(); draw(); } },
				[ [ 'failover', _('Failover (priority order)') ], [ 'balance', _('Load balance (by weight)') ], [ 'off', _('Primary WAN only') ] ]
					.map(([ v, t ]) => E('option', { 'value': v, 'selected': v == mode ? '' : null }, [ t ])));
			const primarySel = E('select', { 'class': 'cbi-input-select', 'aria-label': _('Primary WAN'),
				'change': (ev) => { primary = ev.target.value; } },
				c.map((r) => E('option', { 'value': r.name, 'selected': r.name == primary ? '' : null }, [ data.netLabel(r.name) ])));

			dom.content(body, [
				E('div', { 'class': `u-sinfo${stTxt[0] == 'triangle-alert' ? ' warn' : ''}` }, [ data.icon(stTxt[0]), E('span', {}, [ stTxt[1] ]) ]),
				E('div', { 'class': 'u-form' }, [
					E('div', { 'class': 'u-frow' }, [
						E('div', { 'class': 'u-flabel' }, [ _('Mode'), ...infoTip(modeTip) ]),
						E('div', { 'class': 'u-fctl' }, [ sel ])
					]),
					E('div', { 'class': 'u-mw-tbl' }, [ table ]),
					warn,
					mode == 'off' ? E('div', { 'class': 'u-frow' }, [
						E('div', { 'class': 'u-flabel' }, [ _('Primary WAN') ]),
						E('div', { 'class': 'u-fctl' }, [ primarySel ])
					]) : '',
					E('details', { 'class': 'u-mw-tgt' }, [
						E('summary', {}, [ _('Health check targets') ]),
						targets
					]),
					E('div', { 'class': 'u-frow' }, [
						E('div', { 'class': 'u-flabel' }),
						E('div', { 'class': 'u-sacts' }, [ save, msg ])
					])
				])
			]);
		};

		draw();
		return body;
	},

	/* pbr: master switch and simple policy rows; reloadFn redraws the page */
	pbrSettings(set, pbr, reloadFn, wanNames) {
		const rows = pbr.policies.map((p) => Object.assign({}, p, { on: p.enabled }));
		let enabled = pbr.enabled;
		const removed = [];
		const msg = E('span', { 'class': 'u-ebar-msg', 'role': 'status' });
		const body = E('div', {});
		const clearMsg = () => {
			if (msg.classList.contains('u-bad')) {
				msg.className = 'u-ebar-msg';
				dom.content(msg, '');
			}
		};

		body.addEventListener('input', clearMsg);
		body.addEventListener('change', clearMsg);
		const targets = () => {
			const list = [ ...new Set([ ...(wanNames || []), ...rows.map((r) => r.target).filter((x) => x && x != 'ignore'), 'ignore' ]) ];

			return list.map((n) => [ n, n == 'ignore' ? _('Ignore (do not route)') : data.netLabel(n) ]);
		};

		const save = E('button', { 'type': 'button', 'class': 'btn cbi-button-action', 'click': (ev) => {
			const btn = ev.currentTarget;
			const names = new Set();
			const err = rows.some((r) => {
				const n = r.name.trim();

				if (!n) return true;
				if (names.has(n)) return true;
				names.add(n);
				return false;
			}) ? _('Each policy needs a unique name.')
				: rows.some((r) => !r.target)
					? _('Each policy needs a target WAN.')
					: rows.some((r) => !(r.src.trim() || r.dest.trim() || r.port.trim() || (r.sport || '').trim()))
						? _('Each policy needs at least one source, destination or port.')
						: rows.some((r) => r.port && data.splitList(r.port).some((p) => !/^\d{1,5}(-\d{1,5})?$/.test(p) || p.split('-').some((x) => +x < 1 || +x > 65535)))
							? _('Enter ports as numbers or ranges (1-65535), separated by spaces or commas.')
							: null;

			msg.className = 'u-ebar-msg';
			if (err) {
				dom.content(msg, err);
				msg.className = 'u-ebar-msg u-bad';
				return;
			}
			rows.forEach((r) => { r.name = r.name.trim(); });
			writePbr(enabled, rows, removed);
			btn.disabled = true;
			uci.save().then(() => ui.changes.init()).then(() => reloadFn()).catch((e) => {
				console.warn('cortex: saving pbr failed', e);
				btn.disabled = false;
				dom.content(msg, _('Saving failed. Check the values and try again.'));
				msg.className = 'u-ebar-msg u-bad';
			});
		} }, [ _('Save') ]);

		const draw = () => {
			const choices = targets();
			const table = set.table([
				[ _('Name'), (r) => E('input', { 'type': 'text', 'class': 'cbi-input-text', 'style': 'width:10em', 'value': r.name,
					'aria-label': _('Policy name'), 'input': (ev) => { r.name = ev.target.value; } }) ],
				[ _('Target WAN'), (r) => E('select', { 'class': 'cbi-input-select', 'style': 'width:auto;max-width:180px', 'aria-label': _('Target WAN'), 'change': (ev) => { r.target = ev.target.value; } },
					choices.map(([ v, t ]) => E('option', { 'value': v, 'selected': v == r.target ? '' : null }, [ t ]))) ],
				[ _('Sources'), (r) => E('input', { 'type': 'text', 'class': 'cbi-input-text', 'style': 'width:8em', 'value': r.src,
					'placeholder': _('Any'), 'aria-label': _('Local addresses or devices'), 'input': (ev) => { r.src = ev.target.value; } }) ],
				[ _('Destinations'), (r) => E('input', { 'type': 'text', 'class': 'cbi-input-text', 'style': 'width:8em', 'value': r.dest,
					'placeholder': _('Any'), 'aria-label': _('Remote addresses or domains'), 'input': (ev) => { r.dest = ev.target.value; } }) ],
				[ _('Ports / Protocol'), (r) => {
					const proto = PBR_PROTO.slice();
					const opts = proto.some(([ v ]) => v == r.proto) ? proto : proto.concat([ [ r.proto, r.proto ] ]);

					return E('span', { 'style': 'display:inline-flex;gap:6px;align-items:center' }, [
						E('input', { 'type': 'text', 'class': 'cbi-input-text', 'style': 'width:4em', 'value': r.port, 'placeholder': _('Any'),
							'aria-label': _('Remote ports'), 'input': (ev) => { r.port = ev.target.value; } }),
						E('select', { 'class': 'cbi-input-select', 'style': 'width:auto', 'aria-label': _('Protocol'), 'change': (ev) => { r.proto = ev.target.value; } },
							opts.map(([ v, t ]) => E('option', { 'value': v, 'selected': v == r.proto ? '' : null }, [ t ])))
					]);
				} ],
				[ _('On'), (r) => E('input', { 'type': 'checkbox', 'class': 'u-toggle', 'role': 'switch', 'checked': r.on ? '' : null,
					'aria-label': _('Enable %s').format(r.name || _('policy')), 'change': (ev) => { r.on = ev.target.checked; } }) ],
				[ '', (r) => E('button', { 'type': 'button', 'class': 'btn cbi-button', 'title': _('Remove'),
					'aria-label': _('Remove %s').format(r.name || _('policy')),
					'click': () => { rows.splice(rows.indexOf(r), 1); if (r.sid) removed.push(r.sid); draw(); } }, [ data.icon('trash-2') ]) ]
			], rows, null, _('No policy routing rules. Everything uses the primary WAN.'));

			const add = E('button', { 'type': 'button', 'class': 'u-link', 'click': () => {
				rows.push({ name: '', target: (wanNames || []).filter((n) => n != 'ignore')[0] || 'ignore', src: '', dest: '', port: '', proto: '', on: true });
				draw();
			} }, [ _('Add Policy') ]);
			const sw = E('label', { 'class': 'u-fcheck u-ftoggle' }, [
				E('span', {}, [ _('Enabled') ]),
				E('input', { 'type': 'checkbox', 'class': 'u-toggle', 'role': 'switch', 'checked': enabled ? '' : null,
					'aria-label': _('Enable policy routing'), 'change': (ev) => { enabled = ev.target.checked; } })
			]);

			dom.content(body, [
				E('div', { 'class': 'u-form' }, [
					E('div', { 'class': 'u-frow' }, [
						E('div', { 'class': 'u-flabel' }, [ _('Policy routing'), ...infoTip(_('Send chosen devices, destinations or ports through a specific WAN; "Ignore" excludes them. With strict enforcement (the default), matching traffic is dropped while the target WAN is down.')) ]),
						E('div', { 'class': 'u-fctl' }, [ sw ])
					]),
					E('div', { 'class': 'u-mw-tbl' }, [ table ]),
					E('div', { 'class': 'u-slinks' }, [ add ]),
					E('div', { 'class': 'u-frow' }, [
						E('div', { 'class': 'u-flabel' }),
						E('div', { 'class': 'u-sacts' }, [ save, msg ])
					])
				])
			]);
		};

		draw();
		return body;
	}
});
