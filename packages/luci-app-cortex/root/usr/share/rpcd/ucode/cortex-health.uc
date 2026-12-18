// rpcd ucode plugin: object "cortex.health".
//
//   status -> { wans: { iface: [ [ hour, ms | null ] ] }, now, target }
//       the hourly latency per WAN to the health target (target: its
//       name) from the log of /usr/libexec/cortex-health (cortex.health):
//       ms, or null when that WAN was down; an hour with no line was not
//       measured (router off).
//   router -> { cpu_pct, cpu_hist, cpu_hist_t, load1, mem_total, mem_avail,
//               mem_pct, mem_hist, mem_hist_t, storage: [ { tier, path,
//               total, free } ], conntrack: { count, max } | null, now }
//       the dashboard's Router health widget: CPU busy percent since the
//       previous call (/proc/stat), load average, memory (/proc/meminfo),
//       root and /tmp storage (bytes) and the conntrack table, with the
//       last HIST samples of CPU and memory and their sample times (epoch
//       seconds) for the sparklines (one sample per GAP seconds).

'use strict';

import * as fs from 'fs';
const readfile = fs.readfile;
import { LOG, TARGET, parse } from 'cortex.health';

const HIST = 30, GAP = 2;
let prev = null, last = 0, hist = { cpu: [], cpu_t: [], mem: [], mem_t: [] };

/* total and idle CPU jiffies: the first eight counters of /proc/stat */
function cpuTime() {
	const f = split(trim(split(readfile('/proc/stat') ?? '', '\n')[0] ?? ''), /[ ]+/);

	if (f[0] != 'cpu')
		return null;

	let tot = 0;

	for (let i = 1; i <= 8; i++)
		tot += +f[i] || 0;

	return { tot, idle: (+f[4] || 0) + (+f[5] || 0) };
}

/* MemTotal and MemAvailable (MemFree + Buffers + Cached when the kernel
   has no MemAvailable) in bytes */
function memory() {
	let total = 0, avail = 0, rest = 0;

	for (let l in split(readfile('/proc/meminfo') ?? '', '\n')) {
		const m = match(l, /^([A-Za-z]+):[ ]+([0-9]+)/);

		if (!m)
			continue;

		if (m[1] == 'MemTotal')
			total = +m[2];
		else if (m[1] == 'MemAvailable')
			avail = +m[2];
		else if (m[1] == 'MemFree' || m[1] == 'Buffers' || m[1] == 'Cached')
			rest += +m[2];
	}

	if (!(total > 0))
		return null;

	return { total: total * 1024, avail: (avail > 0 ? avail : rest) * 1024 };
}

function storageOf(tier, path) {
	if (fs.statvfs) {
		let st;

		try { st = fs.statvfs(path); } catch (e) { return null; }

		if (!st)
			return null;

		const fr = +st.frsize || +st.bsize || 0;
		const total = +st.totalsize || (+st.blocks || 0) * fr;
		const free = +st.freesize || (+st.bfree || 0) * fr;

		return total > 0 ? { tier, path, total, free: free > 0 ? free : 0 } : null;
	}

	/* ucode-mod-fs before 2026.07 has no statvfs: read df -Pk (1024-byte blocks) */
	const p = fs.popen(`df -Pk ${path}`, 'r');

	if (!p)
		return null;

	let out = '';

	try { out = p.read('all') ?? ''; } catch (e) {}
	try { p.close(); } catch (e) {}

	const lines = split(trim(out), '\n');

	for (let i = 1; i < length(lines); i++) {
		const f = split(lines[i], /[ ]+/);

		if (length(f) >= 6 && f[5] == path) {
			const total = (+f[1] || 0) * 1024, free = (+f[3] || 0) * 1024;

			return total > 0 ? { tier, path, total, free: free > 0 ? free : 0 } : null;
		}
	}

	return null;
}

function conntrack() {
	const c = match(trim(readfile('/proc/sys/net/netfilter/nf_conntrack_count') ?? ''), /^([0-9]+)$/);
	const m = match(trim(readfile('/proc/sys/net/netfilter/nf_conntrack_max') ?? ''), /^([0-9]+)$/);

	return c && m && +m[1] > 0 ? { count: +c[1], max: +m[1] } : null;
}

function load1() {
	const m = match(trim(readfile('/proc/loadavg') ?? ''), /^([0-9]+[.]?[0-9]*)/);

	return m ? +m[1] : null;
}

function sample() {
	const now = time();
	const c = cpuTime(), m = memory();
	let cpu = null;

	if (prev && c && c.tot > prev.tot) {
		const dTot = c.tot - prev.tot, dIdle = c.idle - prev.idle;

		if (dIdle >= 0)
			cpu = int((dTot - dIdle) * 100.0 / dTot + 0.5);
	}

	prev = c;

	const memPct = m ? int((m.total - (m.avail > m.total ? m.total : m.avail)) * 100.0 / m.total + 0.5) : null;

	if (now - last >= GAP) {
		if (cpu != null) {
			push(hist.cpu, cpu);
			push(hist.cpu_t, now);
			if (length(hist.cpu) > HIST) {
				hist.cpu = slice(hist.cpu, length(hist.cpu) - HIST);
				hist.cpu_t = slice(hist.cpu_t, length(hist.cpu_t) - HIST);
			}
		}
		if (memPct != null) {
			push(hist.mem, memPct);
			push(hist.mem_t, now);
			if (length(hist.mem) > HIST) {
				hist.mem = slice(hist.mem, length(hist.mem) - HIST);
				hist.mem_t = slice(hist.mem_t, length(hist.mem_t) - HIST);
			}
		}
		last = now;
	}

	const storage = [];

	for (let s in [ storageOf('flash', '/'), storageOf('ram', '/tmp') ])
		if (s) push(storage, s);

	return {
		cpu_pct: cpu, cpu_hist: hist.cpu, cpu_hist_t: hist.cpu_t, load1: load1(),
		mem_total: m ? m.total : null, mem_avail: m ? m.avail : null, mem_pct: memPct,
		mem_hist: hist.mem, mem_hist_t: hist.mem_t,
		storage, conntrack: conntrack(), now
	};
}

const methods = {
	status: {
		call: function() {
			const wans = {};

			for (let l in split(trim(readfile(LOG) ?? ''), '\n')) {
				const f = parse(l);
				if (f)
					push(wans[f[1]] ??= [], [ f[0], f[2] ]);
			}

			return { wans, now: time(), target: TARGET.name };
		}
	},

	router: {
		call: function() {
			return sample();
		}
	}
};

return { 'cortex.health': methods };
