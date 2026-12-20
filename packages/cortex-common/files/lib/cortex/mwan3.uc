// cortex.mwan3: the mwan3 interfaces that can carry a WAN, shared by the
// latency daemon and the ISP lookup so both pick the same interfaces.
//
// mwan3 keeps IPv4 and IPv6 in separate interfaces (wan, wan6); a group is
// the WAN connection the UI names (wan), with its active protocol members.
// "up" means the section is enabled and mwan3 reports the interface up;
// "active" means the interface is in a policy mwan3 currently marks for.
// The wrapper command is the only supported way to bind a command to an
// interface: it sets the device, source, family and firewall mark.
//
// Licensed under the GNU General Public License v2.0 only.
'use strict';

export const BIN = '/usr/sbin/mwan3';
export const WRAPPER = '/lib/mwan3/libwrap_mwan3_sockopt.so.1.0';

/* a safe mwan3 interface name (also used as a shell argument and file name) */
export function valid_iface(n) {
	return type(n) == 'string' && match(n, /^[A-Za-z0-9_]{1,15}$/) ? n : null;
};

function base_of(name, family, sections) {
	if (family != 'ipv6')
		return name;

	if (match(name, /_6$/)) {
		const b = substr(name, 0, length(name) - 2);

		if (b in sections) return b;
	}

	if (match(name, /6$/)) {
		const b = substr(name, 0, length(name) - 1);

		if (b in sections && sections[b].family != 'ipv6') return b;
	}

	return name;
};

/*
 * UCI mwan3 interface sections [{ name, family, enabled }] and the reply of
 * "ubus call mwan3 status" -> active WAN groups:
 *   [{ name, active, members: { "4": { iface, enabled, up, active },
 *                               "6": { ... } },
 *      ifaces: [ member names ] }]
 * Only groups with at least one enabled, up member are returned, in config
 * order. "active" is true when one of its up members is carrying traffic.
 */
export function active_wans(ifaces, status) {
	const sections = {};

	for (let s in (ifaces ?? []))
		if (valid_iface(s?.name))
			sections[s.name] = s;

	const live = status?.interfaces ?? {};
	const carrying = {};
	const policies = status?.policies ?? {};

	for (let fam in keys(policies)) {
		const pol = policies[fam] ?? {};

		for (let p in keys(pol)) {
			const arr = pol[p] ?? [];

			for (let i = 0; i < length(arr); i++)
				if (arr[i]?.interface) carrying[arr[i].interface] = true;
		}
	}

	const groups = {}, order = [];

	for (let name in keys(sections)) {
		const s = sections[name];
		const family = s.family == 'ipv6' ? '6' : '4';
		const base = base_of(name, family == '6' ? 'ipv6' : 'ipv4', sections);

		if (!(base in groups)) {
			groups[base] = { name: base, active: false, members: {}, ifaces: [] };
			push(order, base);
		}

		const g = groups[base];
		const enabled = s.enabled != '0' && s.enabled !== false;
		const up = enabled && live[name]?.up === true;

		g.members[family] = { iface: name, enabled, up, active: up && carrying[name] === true };
		push(g.ifaces, name);

		if (up && carrying[name] === true)
			g.members[family].active = true;
	}

	const out = [];

	for (let base in order) {
		const g = groups[base];
		let up = false;

		for (let f in [ '4', '6' ])
			if (g.members[f]?.up) up = true;

		/* which family carries the router's traffic: IPv4 when the group has
		   it, else IPv6 (the UI and latency targets are IPv4-first) */
		g.active = g.members['4']?.up ? g.members['4'].active === true : g.members['6']?.active === true;

		if (up) push(out, g);
	}

	return out;
};

/* the member of a group that can carry IPv4 or IPv6, or null */
export function member_of(group, family) {
	const key = family == 'ipv6' || family == 6 || family == '6' ? '6' : '4';
	const m = group?.members?.[key];

	return m?.up ? m : null;
};
