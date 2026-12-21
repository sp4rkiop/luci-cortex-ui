'use strict';
'require view';
'require poll';
'require rpc';
'require dom';
'require uci';
'require cortex.data as data';
'require cortex.ui as cui';
'require cortex.chart as chart';
'require cortex.speedtest as speedtest';
'require cortex.latency as latency';
'require cortex.dashw as dashw';

'require cortex.chanai as chanai';
'require cortex.mwan3 as mwan3';
'require cortex.radio as radio';
'require cortex.nlbw as nlbw';

/*
 * Cortex dashboard: the console column (this
 * router, device chain, gateway, uptime, firmware state, the uplink with
 * its 24 h reachability, IPv4 address, period usage, live throughput with
 * a scrolling sparkline, internet latency and the speed test), Default
 * WiFi Speeds, the chart card (collectd history, the newest point kept
 * live, latency overlay and the health bar) and the widget cards
 * (cortex/dashw.js). Styles: cortex/dash.css.
 *
 * Live throughput: the cortex.live server-sent event stream (its period
 * comes with each sample),
 * or a network.device status read every 500 ms if it is unavailable; only
 * while the tab is visible. The
 * source is the uplink's own device: the WAN device, or on a router that
 * reaches the Internet through its LAN, the one LAN port that is up.
 * Those counters come from the hardware (switch MIB, frame-engine GDM),
 * so flows the PPE forwards are included; the bridge (br-lan) only counts
 * what reaches the CPU. Licensed to the public under the Apache License 2.0.
 */

/* the hourly latency per WAN to the health target (/usr/libexec/cortex-health) */
const callHealth = rpc.declare({ object: 'cortex.health', method: 'status', expect: { '': {} } });
/* the Router health widget's CPU, memory, storage and connection stats */
const callRouter = rpc.declare({ object: 'cortex.health', method: 'router', expect: { '': {} } });
/* SSL certificates of the Dynamic DNS names (Settings › Internet) */
const callCerts = rpc.declare({ object: 'cortex.wan', method: 'certs', expect: { certs: [] } });
/* the other WANs' ISPs (cortex.isp wans); expect unwraps to the wans map */
const callIspWans = rpc.declare({ object: 'cortex.isp', method: 'wans', params: [ 'interfaces' ], expect: { wans: {} } });
/* the console-column cards, in default order (the Dashboard Cards panel) */
const CARDS = {
	internet: _('Internet'),
	health: _('Router health'),
	mwan: _('Multi-WAN'),
	wifi: _('Default WiFi Speeds'),
	qos: _('Traffic Prioritization')
};
/* STREAM: cortex-live's period until its first sample names it (older routers do not) */
const LIVE = 500, STREAM = 250, SPAN = 20000;
/* Internet uptime at least this share of latency probes answered (percent) is healthy */
const HEALTHY_PCT = 99;

/*
 * Reachability from latency history lists (one per target): per 5-minute
 * bucket the best target's probes answered / sent, summed. -> percent or null.
 */
function availPct(lists) {
	const best = {};

	(lists || []).forEach((r) => (r?.points || []).forEach((p) => {
		const sent = +p[5] || 0, lost = +p[6] || 0;

		if (!sent || lost > sent)
			return;

		const cur = best[p[0]];

		if (!cur || lost * cur.sent < cur.lost * sent)
			best[p[0]] = { sent, lost };
	}));

	const v = Object.values(best);
	const sent = v.reduce((a, b) => a + b.sent, 0);
	const lost = v.reduce((a, b) => a + b.lost, 0);

	return sent ? 100 * (1 - lost / sent) : null;
}

function chartEmpty(title, text) {
	return E('div', { 'class': 'u-cgrid' }, [
		E('div', { 'class': 'u-cgrid-g' }, Array.from({ length: 6 }, () => E('i'))),
		E('div', { 'class': 'u-cgrid-m' }, [ cui.icon('chart-column'), E('div', {}, [ E('strong', {}, [ title ]), text ? E('span', {}, [ text ]) : '' ]) ])
	]);
}

function chainItem(icon, n, label) {
	return E('span', { 'class': 'u-chain-i', 'data-tip': label }, [ cui.icon(icon), String(n) ]);
}

const upLong = (s) => data.fmtDuration(s, { long: true });

/* the device whose counters stand for Internet traffic (see the header) */
function uplinkDev(s) {
	const u = s.uplink;
	const w = u && u.kind != 'lan' ? u.iface : s.wans.filter((i) => i.up)[0];
	const up = s.ports.filter((p) => p.up);

	if (w)
		return { name: w.device || w.l3_device, label: data.netLabel(w.interface), facing: false };
	if (s.lan && up.length == 1)
		return { name: up[0].device, label: _('LAN uplink'), facing: false };
	if (s.lan)
		return { name: s.lan.l3_device || s.lan.device, label: _('Local LAN bridge'), facing: true };

	return null;
}

/* a sparkline of the last samples: line and area, with a dot on the newest;
   hidden until there are two samples to join */
function sparkline(hist, lo) {
	const a = (hist || []).filter(Number.isFinite);
	const svg = data.svgEl('svg', { 'viewBox': '0 0 100 28', 'preserveAspectRatio': 'none', 'aria-hidden': 'true' });
	let dot = null;

	if (a.length > 1) {
		let hi = -Infinity, low = Infinity;

		a.forEach((x) => { if (x > hi) hi = x; if (x < low) low = x; });
		if (lo != null && lo < low) low = lo;
		/* a flat series would hug an edge: draw it in the middle */
		if (hi == low) { hi += 1; low -= 1; }

		const span = hi - low, y = (x) => 26 - (x - low) / span * 22;
		const pts = a.map((x, i) => `${(i / (a.length - 1) * 100).toFixed(2)},${y(x).toFixed(1)}`).join(' ');

		svg.appendChild(data.svgEl('polygon', { 'points': `0,28 ${pts} 100,28` }));
		svg.appendChild(data.svgEl('polyline', { 'points': pts }));
		dot = E('i', { 'style': `top:${(y(a[a.length - 1]) / 28 * 100).toFixed(1)}%` });
	}

	return E('div', { 'class': 'u-hw-spk', 'data-tip': a.length > 1 ? _('Last %d samples').format(a.length) : null,
		'style': a.length > 1 ? null : 'visibility:hidden', 'aria-hidden': 'true' }, [ svg, dot || '' ]);
}

/* one resource bar: label, value text, filled share; red at 90%, orange at 75% */
function hbar(label, value, pct, tip) {
	const p = Number.isFinite(pct) ? Math.min(100, Math.max(0, pct)) : null;
	const cls = p == null ? '' : p >= 90 ? 'r' : p >= 75 ? 'y' : '';

	return E('div', {}, [
		E('span', { 'class': 'u-hw-k', 'data-tip': tip || null }, [ label ]),
		E('span', { 'class': 'u-hw-bv' }, [ value ]),
		E('span', { 'class': 'u-hw-bar', 'role': 'img', 'aria-label': `${label}, ${p == null ? _('unknown') : _('%d%% used').format(Math.round(p))}` }, [
			E('b', { 'class': cls, 'style': `width:${p == null ? 0 : Math.max(1, p).toFixed(1)}%${p == null ? ';min-width:0' : ''}` })
		])
	]);
}

return view.extend({
	load() {
		const cfgs = data.loadOpt([ 'nlbwmon', 'sqm', 'ddns' ]);

		return Promise.all([ data.useStyles(), data.load(),
			nlbw.periods(),
			/* one load of the optional configs (one uci changes request, not three) */
			cfgs.then((h) => h.indexOf('nlbwmon') >= 0 ? uci.get_first('nlbwmon', 'nlbwmon', 'database_interval') : null),
			chanai.status(), latency.status(),
			nlbw.names(),
			cfgs.then((h) => h.indexOf('sqm') >= 0 || null),
			data.isp(null), L.resolveDefault(data.deviceIcons(), false),
			cfgs.then((h) => h.indexOf('ddns') >= 0 ? L.resolveDefault(callCerts(), []) : []),
			data.loadCss('dash'), L.resolveDefault(callRouter(), null), mwan3.status() ]);
	},

	/* DDNS names with an issued SSL certificate (Settings › Internet ›
	   Dynamic DNS), per address family: v4 = A records, v6 = AAAA */
	sslNames(fam) {
		const have = new Set(this.certs.filter((c) => c.exists && (c.enabled || c.manual)).map((c) => c.domain));
		return uci.sections('ddns', 'service').filter((d) => d.enabled == '1' && (fam == 6) == (d.use_ipv6 == '1'))
			.map((d) => d.lookup_host).filter((h) => h && have.has(h))
			.filter((h, i, a) => a.indexOf(h) == i);
	},

	/* an address with the padlock before it when a certificate covers it */
	addr(text, fam, long) {
		const names = text ? this.sslNames(fam) : [];
		const t = long ? E('span', { 'class': 'u-ip6', 'data-tip': text }, [ text ]) : E('span', {}, [ text || '-' ]);
		if (!names.length) return text ? (long ? t : text) : '-';
		/* the padlock before the address, as a browser shows it before the URL */
		return E('span', { 'class': 'u-addr' }, [
			E('a', { 'class': 'u-ssl', 'href': L.url('admin/settings/internet'), 'data-tip': names.join(', ') }, [ cui.icon('lock') ]), t ]);
	},

	/* chanaiSt: the render arg, not the module — a parameter named chanai would
	   shadow the require binding and break the poll below */
	render([ , snap, periods, interval, chanaiSt, lat, protos, sqm, isp, devIcons, certs, , router, mw ]) {
		this.certs = certs || [];
		this.snap = snap;
		this.router = router;
		this.mw = mw;
		this.isp = isp;
		this.devIcons = devIcons;
		this.haveSqm = sqm != null;
		this.snapAt = Date.now();
		this.chanai = chanaiSt;
		this.latSt = lat;
		this.monthly = /^\d+$/.test(String(interval || '')) && +interval > 0;
		this.periodStart = dashw.period(periods, interval);
		this.dev = uplinkDev(snap);
		this.names = protos;
		const savedRange = cui.store('cortex.dash.range');
		this.range = Object.hasOwn(chart.RANGES, savedRange) ? savedRange : '1h';
		this.chartView = cui.store('cortex.dash.source-view') == 'wifi' ? 'wifi' : 'internet';
		this.historyRequest = 0;
		this.historyTime = new Intl.DateTimeFormat(undefined, data.DATETIME);
		this.live = null;
		this.win = {};
		this.samples = [];
		this.tail = [];
		this.hist = null;
		this.sparkEl = data.svgEl('svg', { 'class': 'u-dspark', 'viewBox': '0 0 100 48', 'preserveAspectRatio': 'none', 'aria-hidden': 'true' });
		this.liveEl = E('span', { 'class': 'u-live' }, [ '-' ]);
		this.uptimeEl = E('span', {}, [ upLong(snap.info?.uptime) ]);
		this.ispEl = E('span', {}, [ '' ]);
		/* multi-WAN: the selected WAN tab, its uptime % and live rate */
		this.wanSel = null;
		this.wanPctEl = E('span', {}, [ '' ]);
		this.wanRate = {};
		this.ispW = {};
		this.console = E('div', { 'class': 'u-dcol' });
		this.hwBody = E('div');
		this.hwCard = E('section', { 'class': 'u-box u-console' }, [
			E('div', { 'class': 'u-hw-h' }, [ _('Router health') ]),
			this.hwBody
		]);
		this.mwBody = E('div');
		this.mwCard = E('section', { 'class': 'u-box u-console', 'hidden': '' }, [
			E('div', { 'class': 'u-hw-h' }, [ _('Multi-WAN') ]),
			this.mwBody
		]);

		/* a speed test borrows the throughput row and its sparkline; on a
		   multi-WAN router it runs on the selected WAN tab and shows that
		   WAN's own last result */
		this.speed = speedtest.widget({ onMode: (on) => this.testMode(on), onLive: (st) => { this.testSt = st; },
			wan: () => this.wanSel });
		this.speed.load();
		this.chartBody = E('div', { 'class': 'u-chart-box' });
		this.healthEl = E('div', { 'class': 'u-dhealth-box', 'hidden': '' });
		this.sourceMenu = E('select', { 'class': 'cbi-input-select', 'aria-label': _('Traffic source'), 'change': () => {
			cui.store(`cortex.dash.source.${this.chartView}`, this.sourceMenu.value);
			this.tail = [];
			this.history();
		} });
		this.metricMenu = E('select', { 'class': 'cbi-input-select', 'aria-label': _('Chart metric'), 'change': () => this.history() }, [
			E('option', { 'value': 'avg' }, [ _('Average throughput') ]),
			E('option', { 'value': 'peak' }, [ _('Peak throughput') ])
		]);
		this.updateSources();
		this.latency = latency.widget({ open: () => {
			this.wpanel?.close();
			this.lpanel ??= new cui.Panel({});
			this.lpanel.open(_('Internet Latency'), [ { id: 'lat', icon: 'globe', label: _('Internet Latency'), render: () => this.latency.node } ], 'lat');
		} });
		this.latency.load();
		this.widgets = E('div', { 'class': 'u-dgrid' });

		this.chart = chart.create({
			title: _('Throughput'),
			height: 430,
			/* an even grid, close to a compact Internet chart (about
			   23 x 10) without copying one */
			grid: { cols: 20, rows: 8 },
			/* straight lines between the one-minute (1h) to 35-minute (1W)
			   averages: a curve would invent values between them. Latency
			   has a strip of its own under the throughput, on its own scale;
			   its probes are not on the minute, so one missing bucket in a
			   row is not a gap there */
			curve: 'linear',
			values: true,
			strip: 72,
			min: 1000,
			series: [ { label: _('Download'), cls: 'down', arrow: '↓' }, { label: _('Upload'), cls: 'up', arrow: '↑' },
				{ label: _('Latency'), cls: 'lat', axis: 'y2', bridge: 2 } ],
			fmt: (v) => data.fmtRate(v),
			y2fmt: (v) => data.fmtMs(v),
			tooltip: (d, i, hidden) => dashw.tooltip(this.historyTime, d, i, hidden),
			hidden: cui.store('cortex.dash.hidden') || [],
			onToggle: (h) => cui.store('cortex.dash.hidden', h)
		});
		this.chart.tip.classList.add('u-dash-tip');

		/* range switch and the live-fallback tag; history() shows one or the
		   other depending on whether collectd/RRD has data */
		this.rangeCap = cui.cap(Object.entries(chart.RANGES).map(([ id, range ]) => ({ id, label: range.label })), this.range, (r) => {
			this.range = r;
			cui.store('cortex.dash.range', r);
			this.history();
		}, 'u-cap-sm u-drange');
		this.liveTag = E('span', { 'class': 'u-muted u-dlive', 'data-tip': _('The router has no statistics service, so this chart shows the last few minutes of live throughput.') }, [ _('Live · 5 min') ]);
		this.liveTag.hidden = true;

		const root = this.root = E('div', { 'class': 'u-dash' }, [
			this.console,
			E('div', { 'class': 'u-dmain' }, [
				dashw.box(null, [
					E('div', { 'class': 'u-chart-bar' }, [
						cui.cap([ { id: 'internet', label: _('Internet') }, { id: 'wifi', label: _('WiFi') } ], this.chartView, (view) => {
							this.chartView = view;
							cui.store('cortex.dash.source-view', view);
							this.tail = [];
							this.updateSources();
							this.history();
						}, 'u-cap-sm'),
						this.sourceMenu,
						this.metricMenu,
						this.liveTag,
						this.rangeCap
					]),
					/* the legend: each series with its newest value; a chip hides or shows it */
					this.chart.legend,
					this.chartBody,
					this.healthEl
				], null, 'u-chart-card'),
				this.widgets
			])
		]);

		this.draw();
		this.history();
		this.uptime();
		this.loadApps().then(() => dashw.draw(this));
		this.startLive();

		data.poll(() => Promise.all([ data.load(true), this.chanai && dashw.layout().includes('channels') ? chanai.status().then((r) => r ?? this.chanai) : this.chanai ]).then(([ s, c ]) => {
			this.snap = s;
			this.snapAt = Date.now();
			this.chanai = c;
			const dev = uplinkDev(s);
			if (dev?.name != this.dev?.name) { this.dev = dev; this.samples = []; }
			if (this.updateSources())
				this.history();
			this.draw();
		}), 30);
		/* data.poll: these were all fetched just now (load(), above) */
		data.poll(() => this.history(), 60);
		data.poll(() => this.loadApps().then(() => dashw.draw(this)), 120);
		/* Router health: its own samples for the CPU and memory sparklines */
		data.poll(() => Promise.all([ L.resolveDefault(callRouter(), null), mwan3.status() ]).then(([ r, mw ]) => {
			if (r) {
				this.router = r;
				this.drawRouterHealth();
			}
			this.mw = mw;
			this.drawMultiWan();
			this.pollWanRates();
		}), 5);
		data.poll(() => Promise.all([ latency.status(), data.isp(this.isp) ]).then(([ l, isp ]) => {
			this.isp = isp;
			this.latSt = l || this.latSt;
			this.uptime();
			this.draw();
		}), 300);
		this.ispWait();

		return root;
	},

	/*
	 * Live counters: the cortex.live event stream (uhttpd server-sent events,
	 * pushed by the router every STREAM ms with its own timestamps), or a LIVE
	 * ms poll of network.device status when the stream is unavailable (then
	 * the stream is tried again every 30 s). Neither runs while the tab is
	 * hidden; a poll never has two reads in flight.
	 */
	startLive() {
		this.runPoll = () => {
			window.clearTimeout(this.liveTimer);
			if (this.stream || this.busy || document.hidden || (this.root.isConnected === false && this.shown))
				return;
			this.shown ||= this.root.isConnected;
			this.busy = true;
			const t0 = Date.now();
			this.tick().catch(() => {}).finally(() => {
				this.busy = false;
				if (!document.hidden && !this.stream)
					this.liveTimer = window.setTimeout(this.runPoll, Math.max(200, LIVE - (Date.now() - t0)));
			});
		};

		document.addEventListener('visibilitychange', () => {
			window.clearTimeout(this.liveTimer);
			/* the gap is not one sample: start the rates again */
			this.win = {};
			if (document.hidden)
				this.stopStream();
			else {
				this.openStream();
				this.glide();
			}
		});
		this.openStream();
		this.glide();
	},

	stopStream() {
		const s = this.stream;

		this.stream = null;
		s?.abort();
	},

	openStream() {
		this.stopStream();
		window.clearTimeout(this.streamTimer);
		this.win = {};
		this.tOff = null;
		this.streamPeriod = null;

		if (!window.ReadableStream || !window.AbortController || !L.env.sessionid || Date.now() < (this.streamRetry || 0))
			return this.runPoll();

		const ctl = this.stream = new AbortController();

		fetch(`${L.env.ubuspath || '/ubus/'}subscribe/cortex.live`, {
			headers: { 'Authorization': `Bearer ${L.env.sessionid}` }, cache: 'no-store', signal: ctl.signal
		}).then((res) => {
			if (!res.ok || !/event-stream/.test(res.headers.get('Content-Type') || ''))
				throw new Error('no event stream');

			const reader = res.body.getReader(), dec = new TextDecoder();
			let buf = '';
			const pump = () => reader.read().then(({ done, value }) => {
				if (done)
					throw new Error('event stream ended');

				buf += dec.decode(value, { stream: true });

				for (let k; (k = buf.indexOf('\n\n')) >= 0; ) {
					const ev = buf.slice(0, k);
					const data = ev.split('\n').filter((l) => l.startsWith('data:')).map((l) => l.slice(5)).join('\n');

					buf = buf.slice(k + 2);
					if (data && this.stream === ctl) {
						try { this.feed(JSON.parse(data)); }
						catch (e) {}
					}
				}

				return pump();
			});

			return pump();
		}).catch(() => {
			if (this.stream !== ctl)
				return;	/* stopped on purpose */

			this.stream = null;
			this.streamRetry = Date.now() + 30000;
			this.win = {};
			this.runPoll();
			this.streamTimer = window.setTimeout(() => {
				if (!document.hidden && !this.stream)
					this.openStream();
			}, 30000);
		});
	},

	/* one pushed sample: { t: router ms, period: ms, d: { netdev: [ rx_bytes, tx_bytes ] } } */
	feed(msg) {
		const cd = this.chartDev(), now = Date.now();

		if (msg?.period > 0)
			this.streamPeriod = +msg.period;

		/* place samples on the browser clock by the router's own spacing:
		   router time plus the smallest delay seen, so jitter in delivery
		   does not show as jitter in the chart */
		if (this.tOff == null || now - msg.t < this.tOff)
			this.tOff = now - msg.t;

		dom.content(this.uptimeEl, upLong((this.snap.info?.uptime || 0) + (now - this.snapAt) / 1000));

		for (const n of new Set([ this.dev?.name, cd?.name ].filter(Boolean))) {
			const c = msg?.d?.[n];

			if (Array.isArray(c))
				this.count(n, +msg.t, c[0], c[1], +msg.t + this.tOff, cd);
		}
	},

	chartDev() {
		return this.sources.get(this.sourceMenu.value);
	},

	tick() {
		const cd = this.chartDev();
		const names = [ ...new Set([ this.dev?.name, cd?.name ].filter(Boolean)) ];

		dom.content(this.uptimeEl, upLong((this.snap.info?.uptime || 0) + (Date.now() - this.snapAt) / 1000));

		if (!names.length)
			return Promise.resolve();

		return Promise.all(names.map((n) => data.devStatus(n))).then((res) => {
			const now = Date.now();

			names.forEach((n, i) => {
				const s = res[i]?.statistics;

				if (s)
					this.count(n, now, s.rx_bytes, s.tx_bytes, now, cd);
			});
		});
	},

	/* rates from the counter readings of the last second, drawn at browser
	   time `now`: one 250 ms sample is too jittery to read, so the figures and
	   the sparkline show the rate averaged over about a second */
	count(n, t, rxb, txb, now, cd) {
		const ring = this.win[n] ??= [];

		ring.push({ t, rx: rxb, tx: txb });

		/* the window base: the newest reading at least a second old, so the
		   rate spans about a second; the ring keeps little more than that */
		let w = ring[0];

		for (let i = ring.length - 1; i >= 0; i--)
			if (t - ring[i].t >= 1000) {
				w = ring[i];
				break;
			}

		while (ring.length > 1 && ring[0].t < w.t)
			ring.shift();

		if (rxb < w.rx || txb < w.tx) {
			/* the counters went backwards (a reset): start the window again */
			this.win[n] = [ { t, rx: rxb, tx: txb } ];
			return;
		}

		if (w.t >= t)
			return;

		const dt = (t - w.t) / 1000, rx = (rxb - w.rx) * 8 / dt, tx = (txb - w.tx) * 8 / dt;

		if (n == this.dev?.name) {
			this.live = this.dev.facing ? [ tx, rx ] : [ rx, tx ];
			this.samples = this.samples.filter((p) => p[0] > now - SPAN - LIVE).concat([ [ now, ...this.live ] ]);
			if (!this.testing)
				this.spark();
			dom.content(this.liveEl, this.rate2(this.live));
		}

		if (n == cd?.name) {
			const row = [ now, ...(cd.facing ? [ tx, rx ] : [ rx, tx ]) ];

			this.tail.push(row);
			this.drawChart();
		}
	},

	/* the sparkline: the live samples of the last SPAN, entering on the right */
	spark() {
		chart.spark(this.sparkEl, this.samples, SPAN, Date.now(), this.delay());
	},

	/*
	 * A speed test in the sparkline: download and upload drawn
	 * upload figures (the average so far, then the result) every 300 ms on
	 * the same scrolling time line as live throughput. Upload appears when
	 * its phase starts.
	 */
	testMode(on) {
		this.testing = on;
		this.testRows = [];
		window.clearInterval(this.testTimer);
		if (on)
			this.testTimer = window.setInterval(() => this.testFeed(), 300);
		this.draw();
		if (!on)
			this.spark();
	},

	testFeed() {
		const st = this.testSt || {}, now = Date.now();
		const avg = (a) => { const x = (a || []).filter((v) => v != null); return x.length ? x.reduce((m, v) => m + v, 0) / x.length : 0; };
		const down = st.down ?? (st.phase == 'download' || st.phase == 'upload' ? avg(st.live?.down) : 0);
		const up = st.up ?? (st.phase == 'upload' ? avg(st.live?.up) : null);

		this.testRows = this.testRows.filter((r) => r[0] > now - SPAN - 1000).concat([ [ now, down * 1e6, up == null ? null : up * 1e6 ] ]);
		chart.spark(this.sparkEl, this.testRows, SPAN, now, this.delay());
	},

	/* how far the sparkline trails real time: one sample and a margin, so
	   the newest point is already there when it scrolls into view */
	delay() {
		return (this.stream ? (this.streamPeriod || STREAM) : LIVE) + 150;
	},

	/* every frame while visible: slide the sparkline */
	glide() {
		if (this.glideOn || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)
			return;

		this.glideOn = true;

		const frame = () => {
			if (document.hidden || (this.root.isConnected === false && this.shown)) {
				this.glideOn = false;
				return;
			}

			chart.sparkScroll(this.sparkEl, Date.now());
			window.requestAnimationFrame(frame);
		};

		window.requestAnimationFrame(frame);
	},

	rate2(r) {
		return [
			E('span', { 'class': 'u-down' }, [ '↓ ', data.fmtRate(r[0]) ]), ' ',
			E('span', { 'class': 'u-up' }, [ '↑ ', data.fmtRate(r[1]) ])
		];
	},

	updateSources() {
		const up = this.dev && !this.dev.facing ? [ this.dev ] : [];
		const wired = this.snap.wans.filter((w) => w.up).map((w) => ({ name: w.device || w.l3_device, label: data.netLabel(w.interface), facing: false }));
		const lan = this.snap.lan && { name: this.snap.lan.l3_device || this.snap.lan.device, label: _('Local LAN bridge'), facing: true };
		const sources = this.chartView == 'wifi' ? this.snap.wifaces.filter((w) => w.up).map((w) => ({
			name: w.ifname, label: w.ssid || w.ifname, facing: w.mode != 'sta'
		})) : up.concat(wired, lan ? [ lan ] : []);
		this.sources = new Map();
		sources.forEach((s) => { if (s.name && !this.sources.has(s.name)) this.sources.set(s.name, s); });
		const preferred = cui.store(`cortex.dash.source.${this.chartView}`);
		const catalog = JSON.stringify(Array.from(this.sources.values()));
		if (catalog === this.sourceCatalog)
			return false;
		this.sourceCatalog = catalog;
		const options = Array.from(this.sources.values(), ({ name, label }) => E('option', { 'value': name }, [ `${label} · ${name}` ]));
		this.sourceMenu.disabled = !options.length;
		dom.content(this.sourceMenu, options.length ? options : E('option', { 'value': '' }, [ _('No source available') ]));
		if (this.sources.has(preferred))
			this.sourceMenu.value = preferred;
		return true;
	},

	/* latency history of the enabled targets (cortex-latency keeps 24 h);
	   wan: an mwan3 WAN name, or null/'' for the default route */
	latHist(range, wan) {
		const ts = (this.latSt?.targets || []).filter((t) => t.enabled).slice(0, 3);

		return Promise.all(ts.map((t) => L.resolveDefault(latency.history(t.id, range, wan), null)));
	},

	/* the selected WAN tab when the console shows tabs: { name, up, w }, else null */
	selInfo() {
		const mw = this.mw;
		const conns = mw?.configured ? mw.conns.filter((w) => w.enabled) : [];

		if (conns.length < 2)
			return null;

		const ui = this.snap?.uplink?.iface;
		const isUp = (n) => !!ui && (n == ui.interface || `${n}_6` == ui.interface);
		const w = conns.filter((x) => x.name == this.wanSel)[0];

		return w ? { name: w.name, up: isUp(w.name), w } : null;
	},

	/* paint an uptime percentage into an element (green / amber / blank) */
	fillPct(el, pct) {
		el.className = pct == null ? '' : pct >= HEALTHY_PCT ? 'u-dok' : 'u-dwarn';
		el.dataset.tip = pct == null ? '' : _('Share of latency probes answered over the last 24 hours or since the last reboot');
		dom.content(el, pct == null ? '' : `${pct.toFixed(2)}%`);

		return pct;
	},

	/* latency points into the chart's buckets: [avg, min, max, loss%] or null;
	   one bucket more than times: the probes after the last row, for the live point */
	alignLat(times, lists) {
		const out = times.map(() => null).concat([ null ]), step = times.length > 1 ? times[1] - times[0] : 60000;

		(lists || []).forEach((r) => (r?.points || []).forEach(([ t, avg, min, max, loss ]) => {
			const i = Math.min(times.length, Math.ceil((t * 1000 - times[0]) / step));

			if (i < 0)
				return;

			const o = out[i] ??= { n: 0, na: 0, avg: 0, min: Infinity, max: 0, loss: 0 };

			o.n++;
			o.loss += +loss || 0;
			if (avg != null) { o.na++; o.avg += avg; o.min = Math.min(o.min, min ?? avg); o.max = Math.max(o.max, max ?? avg); }
		}));

		return out.map((o) => o && [ o.na ? o.avg / o.na : null, o.na ? o.min : null, o.na ? o.max : null, o.loss / o.n ]);
	},

	/* the ISP of the uplink: its logo (by AS number) and name */
	ispTag(isp) {
		/* kept between redraws so the logo does not reload */
		const key = `${isp.asn}/${isp.name}`;

		if (this.ispNode?.key == key)
			return this.ispNode.el;

		const img = E('img', { 'class': 'u-disp-logo', 'alt': '', 'referrerpolicy': 'no-referrer', 'loading': 'lazy',
			'src': data.ispLogo(isp.asn) });

		/* no logo for this AS: the name alone */
		img.addEventListener('error', () => img.remove());

		const el = E('span', { 'class': 'u-disp-n' }, [ isp.asn ? img : '', isp.name ]);

		this.ispNode = { key, el };
		return el;
	},

	/* the router looks the ISP up in the background on first use: ask
	   again shortly instead of waiting for the next five-minute poll */
	ispWait(n = 0) {
		if (!this.isp?.pending || n >= 6)
			return;

		window.setTimeout(() => data.isp(this.isp).then((r) => {
			this.isp = r;
			r?.pending ? this.ispWait(n + 1) : this.draw();
		}), 3000);
	},

	/*
	 * Reachability from the latency probes over the stored history (at most
	 * 24 h; it is kept in RAM, so it starts again at each boot): per 5-minute
	 * bucket the best target's probes answered / sent.
	 * -> { pct } for the default route; also fills the console row, and the
	 * selected WAN's row when a non-uplink WAN tab is selected.
	 */
	uptime() {
		const jobs = [ this.latHist('24h').then((lists) => this.fillPct(this.ispEl, availPct(lists))) ];
		const sel = this.selInfo();

		if (sel && !sel.up)
			jobs.push(this.latHist('24h', sel.name).then((lists) => this.fillPct(this.wanPctEl, availPct(lists))));

		return Promise.all(jobs).then(([ pct ]) => (pct == null ? null : { pct }));
	},

	/* Top Apps and the Application card: the bandwidth monitor's totals per
	   protocol and port, download (rx of the local hosts) and upload */
	loadApps() {
		return nlbw.run([ 'download', '-g', 'proto,port', '-o', '-rx_bytes' ]).then((j) => {
			if (!j || !Array.isArray(j.columns)) {
				this.apps = null;
				return;
			}

			const col = {}, by = {};

			j.columns.forEach((c, i) => col[c] = i);
			(j.data || []).forEach((r) => {
				const proto = r[col.proto], port = r[col.port];
				const name = this.names[nlbw.key(proto, port)] || [ proto, port || null ].filter(Boolean).join('/');

				const a = by[name] ||= { name, rx: 0, tx: 0 };

				a.rx += r[col.rx_bytes] || 0;
				a.tx += r[col.tx_bytes] || 0;
			});
			this.apps = Object.values(by).map((a) => Object.assign(a, { bytes: a.rx + a.tx })).filter((a) => a.bytes > 0).sort((a, b) => b.bytes - a.bytes);
		});
	},

	/* Throughput history from collectd (RAM-backed, empty after a reboot). */
	history() {
		const host = this.snap.board?.hostname;
		const range = this.range, R = chart.RANGES[range] ?? {};
		const source = this.chartDev();
		const metric = this.metricMenu.value;
		const request = ++this.historyRequest;

		const lr = this.chartView == 'internet' && { '1h': '1h', '1d': '24h' }[range];

		if (!source || !host) {
			this.hist = null;
			this.chart.hide();
			this.healthEl.hidden = true;
			dom.content(this.chartBody, this.chartView == 'wifi' ? chartEmpty(_('No WiFi Clients Found'), _('Turn on a WiFi radio and add WiFi clients to see performance data.')) :
				chartEmpty(_('Needs More Data'), _('The router has no interface with traffic counters.')));
			return Promise.resolve();
		}

		const file = data.rrdPath(host, source.name);
		return Promise.all([ chart.rrd(file, range), chart.rrd(file, range, 'MAX'), lr ? this.latHist(lr) : null ]).then(([ average, maximum, lat ]) => {
			if (request !== this.historyRequest)
				return;
			const current = metric == 'peak' ? maximum : average;
			const times = current?.times || [];
			const valuesFor = (sample) => {
				const indices = new Map(sample?.times.map((time, i) => [ time, i ]));
				return (source.facing ? [ 1, 0 ] : [ 0, 1 ]).map((k) => times.map((time) => {
					const value = sample?.cols[k]?.[indices.get(time)];
					return value == null ? null : value * 8;
				}));
			};
			const avg = valuesFor(average), peak = valuesFor(maximum);
			const values = metric == 'peak' ? peak : avg;
			const latv = this.alignLat(times, lat), latLive = latv.pop();

			L.resolveDefault(callHealth(), null).then((h) => {
				if (request === this.historyRequest)
					this.drawHealth(times, h);
			});

			if (values[0].filter((v) => v != null).length < 5)
				return this.liveHistory(source, request);

			this.setLive(false);
			this.hist = { times, values: values.concat([ latv.map((l) => l?.[0] ?? null) ]), detail: { avg, peak, lat: latv }, latLive,
				labels: chart.labels(times, R.every, new Intl.DateTimeFormat(undefined, R.axis)) };
			/* fade in only a different chart (range, source, metric), not the minute refresh */
			const key = `${range}/${source.name}/${metric}`;

			this.drawChart(key != this.histKey);
			this.histKey = key;

			if (this.chartBody.firstChild !== this.chart.node)
				dom.content(this.chartBody, this.chart.node);
		});
	},

	/* collectd/RRD has no data for this source: draw the last few minutes of
	   live throughput from luci-bwc instead, with the long ranges hidden. */
	liveHistory(source, request) {
		return chart.realtime(source.name).then((d) => {
			if (request !== this.historyRequest)
				return;

			if (!d) {
				this.hist = null;
				this.chart.hide();
				dom.content(this.chartBody, chartEmpty(_('Needs More Data'),
					_('The statistics service keeps available history in RAM and starts again after each reboot.')));
				return;
			}

			const times = d.times;
			const series = (source.facing ? [ 1, 0 ] : [ 0, 1 ]).map((k) => d.cols[k].map((v) => v * 8));

			this.setLive(true);
			this.hist = { times, values: [ series[0], series[1], times.map(() => null) ],
				detail: { avg: series, peak: series, lat: times.map(() => null) },
				labels: chart.labels(times, chart.LIVE.every, new Intl.DateTimeFormat(undefined, chart.LIVE.axis)) };

			const key = `live/${source.name}`;

			this.drawChart(key != this.histKey);
			this.histKey = key;

			if (this.chartBody.firstChild !== this.chart.node)
				dom.content(this.chartBody, this.chart.node);
		}, () => {
			if (request === this.historyRequest) {
				this.hist = null;
				this.chart.hide();
				dom.content(this.chartBody, chartEmpty(_('Needs More Data'),
					_('The statistics service keeps available history in RAM and starts again after each reboot.')));
			}
		});
	},

	/* the range switch and metric belong to collectd history; the live window
	   has neither, so it shows a "Live" tag instead. The latency series has no
	   data in the live window, so chart.js hides its legend chip (values). */
	setLive(live) {
		this.rangeCap.hidden = live;
		this.metricMenu.hidden = live;
		this.liveTag.hidden = !live;
	},

	/* the history plus one live point: the 500 ms samples since its last row */
	drawChart(fade) {
		const h = this.hist;

		if (!h)
			return;

		const end = h.times[h.times.length - 1] || 0;

		this.tail = this.tail.filter((p) => p[0] > end);

		if (!this.tail.length)
			return this.chart.update(fade ? Object.assign({ fade }, h) : h);

		const n = this.tail.length, now = this.tail[n - 1][0];
		const avg = [ 1, 2 ].map((k) => this.tail.reduce((a, p) => a + p[k], 0) / n);
		const max = [ 1, 2 ].map((k) => Math.max(...this.tail.map((p) => p[k])));
		const pick = this.metricMenu.value == 'peak' ? max : avg;

		this.chart.update({ fade, times: h.times.concat([ now ]), labels: h.labels,
			values: [ h.values[0].concat([ pick[0] ]), h.values[1].concat([ pick[1] ]), h.values[2].concat([ h.latLive?.[0] ?? null ]) ],
			detail: { avg: h.detail.avg.map((a, k) => a.concat([ avg[k] ])), peak: h.detail.peak.map((a, k) => a.concat([ max[k] ])), lat: h.detail.lat.concat([ h.latLive ?? null ]) } });
	},

	/*
	 * The health line under the chart, from the hourly health check
	 * (cortex.health TARGET, a few pings through each WAN; kept on flash
	 * for 31 days). One row per WAN that has a check inside the chart's
	 * span (a WAN removed since then has none and no row), one cell per
	 * hour, as wide as the part of the chart that hour covers, so the cells
	 * line up with the time axis: green up to latency.GOOD (50 ms), yellow
	 * above, red when the WAN was down or nothing answered, grey for an
	 * hour without a check (router off) and striped for the current hour
	 * until its check has run. A key under the rows names the colours.
	 */
	drawHealth(times, h) {
		const t0 = (times[0] ?? 0) / 1000, t1 = (times[times.length - 1] ?? 0) / 1000;
		const now = +h?.now || Date.now() / 1000;
		const hours = [];

		for (let t = t0 - t0 % 3600; times.length && t < t1; t += 3600)
			hours.push([ t, Math.min(t + 3600, t1) - Math.max(t, t0) ]);

		const wans = Object.entries(h?.wans || {}).map(([ wan, list ]) => {
			const by = {};
			list.forEach(([ t, ms ]) => { if (hours.some(([ s ]) => s == t)) by[t] = ms; });
			return [ wan, by ];
		}).filter(([ , by ]) => Object.keys(by).length);

		if (!wans.length) {
			this.healthEl.hidden = true;
			return;
		}

		const target = h?.target;
		const cur = this.snap?.uplink?.iface?.interface?.replace(/_?6$/, '');
		const isp = this.isp?.enabled && this.isp.name ? this.isp.name : null;
		const KIND = {
			'': _('Under %d ms').format(latency.GOOD), warn: _('Slower'), bad: _('Down'),
			none: _('No check (router off)'), wait: _('Not checked yet')
		};
		const seen = new Set();

		this.healthEl.hidden = false;
		dom.content(this.healthEl, wans.sort(([ x ], [ y ]) => x.localeCompare(y)).map(([ wan, by ]) => {
			const name = wan == cur && isp ? `${isp} (${data.netLabel(wan)})` : data.netLabel(wan);

			return E('div', { 'class': 'u-dhrow' }, [
				E('span', { 'class': 'u-dhlbl', 'data-tip': name }, [ data.netLabel(wan) ]),
				E('div', { 'class': `u-dhealth${hours.length > 96 ? ' dense' : ''}` }, hours.map(([ t, span ]) => {
					const has = t in by, ms = by[t];
					const cls = !has ? (t + 3600 > now ? 'wait' : 'none') : ms == null ? 'bad' : ms > latency.GOOD ? 'warn' : '';
					const what = !has ? KIND[cls] : ms == null ? _('Down or no Internet') : target ? _('%d ms to %s').format(Math.round(ms), target) : _('%d ms').format(Math.round(ms));

					seen.add(cls);
					return E('i', { 'class': cls, 'style': `flex-grow:${Math.round(span)}`, 'data-tip': `${name} · ${data.fmtDateTime(t)} · ${what}` });
				}))
			]);
		}).concat([
			E('div', { 'class': 'u-dhkey' }, [
				E('span', {}, [ target ? _('Hourly check to %s').format(target) : _('Hourly check') ]),
				...Object.keys(KIND).filter((k) => seen.has(k)).map((k) => E('span', {}, [ E('i', { 'class': k }), KIND[k] ]))
			])
		]));
	},

	/* the 11.1 console: identity, gateway, uptime, firmware, uplink, usage, throughput */
	draw() {
		const s = this.snap;
		const b = s.board || {};
		const online = s.clients.filter((c) => c.online);
		const aps = s.radios.filter((r) => !r.disabled).length;
		const usage = s.clients.reduce((n, c) => n + (c.rx_bytes || 0) + (c.tx_bytes || 0), 0);
		const haveNlbw = s.clients.some((c) => c.rx_bytes != null);
		const ui = s.uplink?.iface;
		const ip4 = (ui?.['ipv4-address'] || [])[0]?.address;
		const ip6 = this.uplinkIp6(s, ui);
		const since = this.periodStart ? new Date(this.periodStart).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) : null;
		const rel = b.release || {};
		const owRev = (/^r\d+(?:\+\d+)?/.exec(rel.revision || '') || [])[0];
		const isp = this.isp?.enabled && this.isp.name ? this.isp : null;
		const widths = (r) => {
			const cur = String(radio.widthOf(r.htmode) || '');
			const five = !/^2/.test(r.band);
			const w160 = chanai.w160Ok(chanai.radio(this.chanai, r.name));
			const dfs = chanai.dfsOk(chanai.radio(this.chanai, r.name));

			return E('div', { 'class': 'u-wspeed' }, [ E('span', { 'class': 'u-wspeed-b' }, [ r.band.replace(/\s*GHz/, ' GHz') ]),
				...(five ? [ '20', '40', '80', '160' ] : [ '20', '40' ]).map((w) => E('span', {
					'class': `u-wspeed-w${w == cur ? ' on' : ''}${r.disabled ? ' off' : ''}${w == '160' && !w160 ? ' na' : ''}`,
					'data-tip': w == '160' && !w160 ? _('160 MHz is not available on this radio') : null }, [ w ])),
				five ? E('span', { 'class': `u-wspeed-w dfs${dfs ? '' : ' na'}`, 'data-tip': dfs ? _('DFS channels in use') : _('DFS channels are not available on this radio') }, [ 'DFS' ]) : '' ]);
		};

		/* active-WAN tabs (mwan3): the console card follows the selected WAN.
		   Only with two or more enabled mwan3 connections; a single-WAN or
		   non-mwan3 router keeps the uplink-only card below. */
		const mw = this.mw;
		const conns = mw?.configured ? mw.conns.filter((w) => w.enabled) : [];
		const tabs = conns.length >= 2;
		const isUp = (n) => !!ui && (n == ui.interface || `${n}_6` == ui.interface);

		if (tabs) {
			this.loadWanIsp(conns.map((w) => w.name));
			if (!conns.some((w) => w.name == this.wanSel))
				this.wanSel = (conns.filter((w) => isUp(w.name))[0] || conns[0])?.name || null;
			this.latency.selectWan(this.wanSel);
			/* the speed-test button shows the selected WAN's own last result */
			if (this.speed && !this.testing)
				this.speed.setWan();
		}

		const sel = this.wanSel;
		const selW = tabs ? conns.filter((w) => w.name == sel)[0] : null;
		const selIface = selW ? ((s.ifaces || []).filter((i) => i.interface == selW.name)[0] || ui) : ui;
		const selIp4 = selW ? (selIface?.['ipv4-address'] || [])[0]?.address : ip4;
		const selIp6 = selW ? this.wanIp6(s, selW.name) : ip6;
		const selIsp = selW ? ((isUp(selW.name) && isp) || [ selW.name, `${selW.name}_6`, `${selW.name}6` ].map((n) => this.ispW?.[n]).filter((x) => x?.name)[0] || null) : isp;
		const selUp = !selW || isUp(selW.name);
		this.wanRateEl = selUp ? null : E('span', {}, this.rateText(sel));

		/* the console column's cards, in the stored order (Dashboard Cards panel) */
		const cards = {
			internet: E('section', { 'class': 'u-box u-console' }, [
				E('div', { 'class': 'u-dident' }, [ cui.glyph('gateway'), E('strong', {}, [ b.model || b.hostname || '?' ]) ]),
				E('div', { 'class': 'u-chain' }, [
					chainItem('router', 1, _('Gateway')),
					E('i', { 'class': 'u-chain-l' }),
					chainItem('ethernet-port', s.ports.filter((p) => p.up).length, _('Ports in use')),
					E('i', { 'class': 'u-chain-l dot' }),
					chainItem('wifi', aps, _('Radios on')),
					E('i', { 'class': 'u-chain-l dot' }),
					chainItem('monitor-smartphone', online.length, _('Clients online'))
				]),
				E('div', {}, cui.kv([
					[ _('Gateway IP'), (s.lan?.['ipv4-address'] || [])[0]?.address || '-' ],
					[ _('System Uptime'), this.uptimeEl ],
					/* whole-router usage, not the selected WAN: it stays here so
					   it never reads as a per-WAN figure */
					[ this.monthly ? _('Monthly Data Usage') : since ? _('Data Usage since %s').format(since) : _('Data Usage'),
						haveNlbw ? E('span', { 'data-tip': _('Traffic to and from outside the local networks in the current bandwidth monitor period (nlbwmon); the whole router, not a single WAN.') }, [ data.fmtBytes(usage) ]) : '-' ],
					[ `${rel.distribution || 'OpenWrt'} ${rel.version || ''}`.trim(), E('span', { 'data-tip': rel.revision || null }, [ owRev || '-' ]) ]
				])),
				E('div', { 'class': 'u-dsep' }),
				tabs ? E('div', { 'class': 'u-wtabs' }, conns.map((w) => E('button', {
					'type': 'button', 'class': `u-wtab${w.name == sel ? ' on' : ''}`, 'aria-pressed': String(w.name == sel),
					'data-tip': w.online ? _('Online') : w.status || null,
					'click': () => { this.wanSel = w.name; this.draw(); this.uptime(); }
				}, [ data.netLabel(w.name) ]))) : '',
				E('div', {}, cui.kv([
					/* the ISP (logo and name) in place of the globe and interface, once known */
					[ E('a', { 'class': 'u-dwan', 'href': L.url('admin/settings/internet'), 'click': (ev) => { if (selIface) { ev.preventDefault(); this.ispPanel(); } },
						'data-tip': selIface && selIsp ? `${data.netLabel(selIface.interface)} · AS${+selIsp.asn}` : null },
						selIface && selIsp ? [ this.ispTag(selIsp) ] : [ cui.icon('globe'), selIface ? data.netLabel(selIface.interface) : _('Internet') ]),
						selUp ? (selIface ? this.ispEl : E('span', { 'class': 'u-bad' }, [ _('Offline') ]))
							: E('span', { 'class': 'u-mw-v' }, [
								/* no "Online" chip while it is up — the uptime % says it;
								   a warning shows only when the WAN is not connected.
								   Primary/Active live in the Multi-WAN card. */
								selW.online ? '' : data.chip(
									selW.status == 'connecting' || selW.status == 'disconnecting' ? _('Connecting') : _('Offline'),
									selW.status == 'connecting' || selW.status == 'disconnecting' ? 'warn' : 'bad'),
								this.wanPctEl
							]) ],
					[ _('IPv4 Address'), this.addr(selIp4, 4) ],
					[ _('IPv6 Address'), this.addr(selIp6, 6, true) ],
					this.testing ? [ _('Speed Test'), this.speed.values ] :
						selUp ? [ _('Throughput'), E('span', { 'data-tip': this.dev ? _('Live, from the hardware counters of %s (%s)').format(this.dev.name, this.dev.label) : null }, [ this.liveEl ]) ]
							: [ _('Throughput'), this.wanRateEl ]
				])),
				(this.dev || this.testing) ? this.sparkEl : '',
				this.testing ? this.speed.info : '',
				this.latency.bar,
				this.speed.node
			]),
			health: this.hwCard,
			mwan: this.mwCard,
			wifi: s.radios.length ? E('section', { 'class': 'u-box u-console' }, [
				E('a', { 'class': 'u-kv u-wspeed-h', 'href': L.url('admin/settings/wifi') }, [ E('span', {}, [ _('Default WiFi Speeds') ]),
					E('span', {}, [ _('Per Radio'), cui.icon('chevron-right') ]) ]),
				E('div', { 'class': 'u-wspeed-l' }, [ _('Channel Widths (MHz)') ]),
				...s.radios.map(widths)
			]) : '',
			qos: this.qosCard()
		};
		const { order, off } = this.cardState();
		const shown = order.filter((k) => cards[k] && off.indexOf(k) < 0);

		dom.content(this.console, [
			...shown.map((k) => cards[k]),
			E('div', { 'class': 'u-dacts' }, [
				E('button', { 'type': 'button', 'class': 'u-link u-dlink', 'click': () => this.cardPanel() }, [ _('Dashboard Cards') ]),
				E('button', { 'type': 'button', 'class': 'u-link u-dlink', 'click': () => dashw.customize(this) }, [ _('Dashboard Widgets') ])
			])
		]);

		dashw.draw(this);
		this.drawRouterHealth();
		this.drawMultiWan();
	},

	/* which console cards are shown, in order (the Dashboard Cards panel) */
	cardState() {
		const st = cui.store('cortex.dash.cards') || {};
		const order = (Array.isArray(st.order) ? st.order : []).filter((k) => CARDS[k]);
		const off = (Array.isArray(st.off) ? st.off : []).filter((k) => CARDS[k]);

		Object.keys(CARDS).forEach((k) => { if (order.indexOf(k) < 0) order.push(k); });

		return { order, off };
	},

	/* which console cards can render on this router (the picker lists only these) */
	cardAvail() {
		const s = this.snap || {};

		return {
			internet: true,
			health: true,
			mwan: !!(this.mw && this.mw.configured),
			wifi: (s.radios || []).length > 0,
			qos: this.haveSqm
		};
	},

	/* the console-card picker: show/hide, and a Reorder mode with drag or
	   arrow keys, exactly like the widgets drawer (dashw.customize) */
	cardPanel() {
		const panel = this.cpanel ??= new cui.Panel({});
		const save = (order, off) => { cui.store('cortex.dash.cards', { order, off }); this.draw(); panel.draw(); };
		const move = (k, d) => {
			const { order, off } = this.cardState();
			const i = order.indexOf(k);

			if (i + d < 0 || i + d >= order.length)
				return;
			order.splice(i, 1);
			order.splice(i + d, 0, k);
			save(order, off);
		};

		const render = () => {
			const { order, off } = this.cardState();
			const avail = this.cardAvail();
			const list = order.filter((k) => avail[k]);
			const st = cui.store('cortex.dash.cards') || {};

			const drag = (ev) => {
				const row = ev.currentTarget.parentNode, wrap = row.parentNode;
				/* window listeners: moving the row in the DOM drops pointer capture */
				const mv = (e) => wrap.insertBefore(row, [ ...wrap.children ].filter((x) => x != row && e.clientY < x.getBoundingClientRect().top + x.offsetHeight / 2)[0] || null);
				const up = () => {
					const next = [ ...wrap.children ].map((x) => x.dataset.k);

					[ 'pointermove', 'pointerup', 'pointercancel' ].forEach((t) => window.removeEventListener(t, t == 'pointermove' ? mv : up));
					row.classList.remove('drag');
					if (next.join() != list.join()) {
						const rest = order.filter((k) => !avail[k]);

						order.splice(0, order.length, ...next, ...rest);
						save(order, off);
					}
				};

				ev.preventDefault();
				row.classList.add('drag');
				[ 'pointermove', 'pointerup', 'pointercancel' ].forEach((t) => window.addEventListener(t, t == 'pointermove' ? mv : up));
			};

			return E('div', { 'class': 'u-wpanel' }, [
				cui.section(null, [
					E('div', { 'class': `u-wlist${this.creorder ? ' on' : ''}` }, list.map((k) => E('div', { 'class': 'u-wpick', 'data-k': k }, [
						this.creorder ? E('button', { 'type': 'button', 'class': 'u-wgrip', 'aria-label': _('Move %s (arrow keys)').format(CARDS[k]),
							'pointerdown': drag,
							'keydown': (ev) => { if (/^Arrow(Up|Down)$/.test(ev.key)) { ev.preventDefault(); move(k, ev.key == 'ArrowUp' ? -1 : 1); } } }) : '',
						E('label', { 'class': 'u-check' }, [
							E('input', { 'type': 'checkbox', 'checked': off.indexOf(k) < 0 ? '' : null,
								'change': (ev) => {
									const o = off.slice();

									if (ev.target.checked) {
										const i = o.indexOf(k);
										if (i >= 0) o.splice(i, 1);
									}
									else
										o.push(k);
									save(order, o);
								} }),
							E('span', {}, [ CARDS[k] ]) ])
					]))),
					E('button', { 'type': 'button', 'class': 'u-link u-wreorder', 'click': () => { this.creorder = !this.creorder; panel.draw(); } },
						[ this.creorder ? _('Done') : _('Reorder') ])
				]),
				cui.note(_('Choices are kept in this browser.')),
				E('div', { 'class': 'u-wfoot' }, [ E('button', { 'type': 'button', 'class': 'u-link u-wrestore',
					'disabled': !st.order && !st.off ? '' : null,
					'click': () => { cui.store('cortex.dash.cards', null); this.creorder = false; this.draw(); panel.draw(); } }, [ _('Restore Default') ]) ])
			]);
		};

		panel.open(_('Dashboard Cards'), [ { id: 'cards', icon: 'layout-grid', label: _('Dashboard Cards'), render } ], 'cards');
	},

	/* Multi-WAN card in the console column (mwan3, only when configured) */
	drawMultiWan() {
		const mw = this.mw;
		const show = !!(mw && mw.configured);

		if (!this.mwCard)
			return;
		this.mwCard.hidden = !show;
		if (!show)
			return;

		dom.content(this.mwBody, [
			E('div', { 'class': 'u-kv' }, [ E('span', {}, [ _('Mode') ]), E('span', {}, [ mwan3.MODE[mw.mode] || mw.mode ]) ]),
			...mw.conns.filter((w) => w.enabled).map((w) => E('div', { 'class': 'u-kv' }, [
				E('span', {}, [ data.netLabel(w.name) ]),
				E('span', { 'class': 'u-mw-v' }, [
					data.chip(w.online ? _('Online')
						: w.status == 'connecting' || w.status == 'disconnecting' ? _('Connecting') : _('Offline'),
						w.online ? 'ok' : w.status == 'connecting' || w.status == 'disconnecting' ? 'warn' : 'bad'),
					mw.isPrimary(w.name) ? data.chip(_('Primary'), 'info') : '',
					mw.isActive(w.name) ? data.chip(_('Active'), 'ok') : ''
				])
			])),
			mw.pbr?.installed ? E('div', { 'class': 'u-kv' }, [
				E('span', {}, [ _('Policy routing') ]),
				E('span', {}, [ mw.pbr.enabled ? (mw.pbr.running ? _('Running') : _('Enabled')) : _('Off') ])
			]) : '',
			E('div', { 'class': 'u-slinks' }, [ E('a', { 'href': L.url('admin/settings/internet') }, [ _('Manage Multi-WAN') ]) ])
		]);
	},

	/* live rates for the WANs the console tabs show besides the uplink */
	pollWanRates() {
		const up = this.snap?.uplink?.iface?.interface;
		const conns = (this.mw?.configured ? this.mw.conns.filter((w) => w.enabled) : [])
			.filter((w) => up && w.name != up && `${w.name}_6` != up);
		const devs = conns.map((w) => {
			const i = (this.snap?.ifaces || []).filter((x) => x.interface == w.name)[0];

			return i?.l3_device || i?.device || null;
		});

		if (!devs.some(Boolean))
			return;

		Promise.all(devs.map((d) => d ? data.devStatus(d) : null)).then((all) => {
			const now = Date.now(), prev = this.wanPrev || {};

			conns.forEach((w, i) => {
				const d = devs[i], st = all[i], rx = st?.statistics?.rx_bytes, tx = st?.statistics?.tx_bytes;

				if (!d || rx == null || tx == null)
					return;

				const p = prev[d];

				if (p && now > p.t)
					this.wanRate[w.name] = [ Math.max(0, (rx - p.rx) / ((now - p.t) / 1000)), Math.max(0, (tx - p.tx) / ((now - p.t) / 1000)) ];

				prev[d] = { t: now, rx, tx };
			});

			this.wanPrev = prev;

			if (this.wanRateEl && this.wanSel)
				dom.content(this.wanRateEl, this.rateText(this.wanSel));
		});
	},

	rateText(n) {
		const r = this.wanRate?.[n];

		return r ? [ E('span', { 'class': 'u-down' }, [ `↓ ${data.fmtRate(r[0])}` ]), ' ',
			E('span', { 'class': 'u-up' }, [ `↑ ${data.fmtRate(r[1])}` ]) ] : [ '-' ];
	},

	/* the other WANs' ISP names: once per WAN set, asked again while a lookup runs */
	loadWanIsp(names) {
		const key = names.join(',');

		if (key == this.ispWKey)
			return;
		this.ispWKey = key;
		this.ispW = {};

		if (!names.length)
			return;

		const ask = () => L.resolveDefault(callIspWans(names), null).then((w) => {
			/* expect unwraps the reply to the wans map itself */
			if (w)
				this.ispW = w;
			this.draw();

			return w;
		});

		ask().then((w) => {
			if (Object.values(w || {}).some((x) => x.pending))
				window.setTimeout(ask, 12000);
		});
	},

	/* Router health card in the console column: CPU and memory with
	   sparklines, then connection tracking, flash storage and RAM disk bars */
	drawRouterHealth() {
		const r = this.router;

		if (!this.hwBody)
			return;

		if (!r) {
			dom.content(this.hwBody, [ E('div', { 'class': 'u-wempty sm' }, [ _('System health data is not available.') ]) ]);
			return;
		}

		const mt = +r.mem_total || 0, used = mt > 0 && Number.isFinite(r.mem_avail) ? Math.max(0, mt - r.mem_avail) : null;
		const load = Number.isFinite(r.load1) ? r.load1 : null;
		const stat = (label, big, note, tip, hist, lo) => E('div', { 'class': 'u-hw-stat' }, [
			E('div', { 'class': 'u-hw-k' }, [ label ]),
			E('div', { 'class': 'u-hw-v' }, [ E('strong', {}, [ big ]),
				note ? E('span', { 'data-tip': tip || null }, [ note ]) : '' ]),
			sparkline(hist, lo)
		]);
		const rows = [];
		const ct = r.conntrack;

		if (ct && Number.isFinite(ct.count) && ct.max > 0)
			rows.push(hbar(_('Connections'), _('%s of %s').format((+ct.count).toLocaleString(), (+ct.max).toLocaleString()),
				ct.count / ct.max * 100, _('Connections tracked, of the maximum the connection tracking table holds.')));

		(r.storage || []).forEach((s) => {
			if (!(s.total > 0))
				return;

			const free = Math.max(0, +s.free || 0), u = Math.max(0, s.total - free), pct = u / s.total * 100;

			if (s.tier == 'ram')
				rows.push(hbar(_('RAM disk'), _('%s of %s').format(data.fmtBytes(u), data.fmtBytes(s.total)), pct,
					_('Temporary storage held in memory. It is wiped when the router reboots.')));
			else
				rows.push(hbar(_('Flash storage'), _('%s free of %s').format(data.fmtBytes(free), data.fmtBytes(s.total)), pct,
					_('Storage that keeps its data across reboots.')));
		});

		dom.content(this.hwBody, [ E('div', { 'class': 'u-hw' }, [
			E('div', { 'class': 'u-hw-duo' }, [
				stat(_('Processor'), Number.isFinite(r.cpu_pct) ? `${Math.round(r.cpu_pct)}%` : '—',
					load != null ? `load ${load.toFixed(2)}` : null,
					_('Load average. Above the number of cores means work is queueing.'), r.cpu_hist, null),
				stat(_('Memory'), Number.isFinite(r.mem_pct) ? `${Math.round(r.mem_pct)}%` : '—',
					used != null ? _('%s of %s').format(data.fmtBytes(used), data.fmtBytes(mt)) : null, null, r.mem_hist, 50)
			]),
			rows.length ? E('div', { 'class': 'u-hw-bars' }, rows) : ''
		]) ]);
	},

	/* the uplink's global IPv6: its own address, else its dynamic _6 companion, else the router's
	   address from the delegated prefix (ISPs that only delegate put none on the WAN) */
	uplinkIp6(s, ui) {
		/* offline: a LAN address from an old prefix is not the uplink's */
		if (!ui)
			return null;

		const name = ui.interface;
		const g = (i) => (i?.['ipv6-address'] || []).map((a) => a.address).filter((a) => !data.isLinkLocal(a) && !data.isULA(a))[0];
		const all = s.ifaces || [];
		const six = all.filter((i) => i.interface == `${name}_6` || i.interface == `${name}6`);

		return g(ui) || six.map(g).filter(Boolean)[0] ||
			all.filter((i) => i.interface != name).map((i) => (i['ipv6-prefix-assignment'] || []).map((p) => p['local-address']?.address).filter((a) => a && !data.isULA(a))[0]).filter(Boolean)[0];
	},

	/*
	 * A non-uplink WAN's global IPv6: only its own interface and its _6/6
	 * companion. No delegated-prefix fallback — that address belongs to the
	 * uplink, and showing it under another WAN is the old WANB bug.
	 */
	wanIp6(s, name) {
		const all = s.ifaces || [];
		const g = (i) => (i?.['ipv6-address'] || []).map((a) => a.address).filter((a) => !data.isLinkLocal(a) && !data.isULA(a))[0];
		const iface = all.filter((i) => i.interface == name)[0];
		const six = all.filter((i) => i.interface == `${name}_6` || i.interface == `${name}6`);

		return g(iface) || six.map(g).filter(Boolean)[0] || null;
	},

	/*
	 * The uplink's (or a selected WAN tab's) side panel: Wired Connectivity
	 * Details (status, provider, interface, port, addresses), Connection
	 * (throughput, latency, loss, uptime), Physical & Link Details (the
	 * Ethernet link), SLA Monitor (the latency targets: latency and
	 * availability over 24 h) and Capacity (Smart Queues' rates). Everything
	 * comes from what the router measures; nothing is estimated.
	 */
	ispPanel() {
		const s = this.snap;
		const sel = this.selInfo();
		const selUp = !sel || sel.up;
		const base = s.uplink?.iface;
		const ui = sel && !sel.up ? ((s.ifaces || []).filter((i) => i.interface == sel.name)[0] || base) : base;

		if (!ui)
			return;

		/* a WiFi uplink: the station's link to the network it joined */
		const sta = selUp && s.uplink.kind == 'wifi' ? s.uplink.wifi : null;
		const isp = selUp ? (this.isp?.enabled && this.isp.name ? this.isp : null)
			: [ sel.name, `${sel.name}_6`, `${sel.name}6` ].map((n) => this.ispW?.[n]).filter((x) => x?.name)[0] || null;
		const title = `${isp?.name || _('Internet')} (${data.netLabel(ui.interface)})`;
		const body = E('div', {}, [ cui.section(null, [ E('span', { 'class': 'u-muted' }, [ _('Loading…') ]) ]) ]);
		const dev = s.devices?.[ui.l3_device || ui.device] || {};
		const lower = s.devices?.[ui.device] || {};
		const ok = (t) => E('span', { 'class': 'u-dok' }, [ t ]);
		const warn = (t) => E('span', { 'class': 'u-dwarn' }, [ t ]);
		const ip6 = selUp ? this.uplinkIp6(s, ui) : this.wanIp6(s, sel.name);
		const ms = (v) => v == null ? '-' : `${Math.round(v)} ms`;
		const rate = selUp ? this.live : this.wanRate[sel.name];

		this.wpanel?.close();
		this.lpanel?.close();
		this.ipanel ??= new cui.Panel({});
		this.ipanel.open(title, [ { id: 'isp', icon: 'binoculars', label: _('Overview'), render: () => body } ], 'isp');

		this.latHist('24h', sel && !sel.up ? sel.name : null).then((hist) => {
			/* a selected non-uplink WAN: its own per-WAN probe values, never
			   the default route's */
			const wst = sel && !sel.up ? (this.latSt?.wans || []).filter((x) => x.name == sel.name)[0] : null;
			const cfg = (this.latSt?.targets || []).filter((t) => t.enabled);
			const targets = wst ? cfg.map((t) => Object.assign({}, t, wst.targets?.[t.id] || { current: null, loss: null, method: t.method, probe: t.probe })) : cfg;
			/* per target: share of probes answered in the stored history */
			const avail = targets.map((t, i) => {
				let sent = 0, lost = 0;

				(hist[i]?.points || []).forEach((p) => { sent += +p[5] || 0; lost += +p[6] || 0; });
				return sent ? 100 * (1 - lost / sent) : null;
			});
			const cur = targets.map((t) => t.current).filter((v) => v != null);
			const loss = targets.map((t) => t.loss).filter((v) => v != null);
			const lat = cur.length ? Math.min(...cur) : null;
			const lossNow = loss.length ? Math.min(...loss) : null;
			const up24 = avail.filter((v) => v != null);
			const uptime24 = up24.length ? Math.max(...up24) : null;
			/* the targets' best latency and loss, graded as on the latency card */
			const level = lat == null ? null : latency.fmt.level({ current: lat, loss: lossNow ?? 0 });
			const q = (uci.sections('sqm', 'queue') || []).filter((x) => x.enabled == '1' && (x.interface == ui.l3_device || x.interface == ui.device || x.interface == ui.interface))[0];
			const passing = up24.length && up24.every((v) => v >= HEALTHY_PCT);

			dom.content(body, [
				cui.section(sta ? _('WiFi Connectivity Details') : _('Wired Connectivity Details'), cui.kv([
					[ _('Connection Status'), ui.up ? ok(_('Online')) : E('span', { 'class': 'u-bad' }, [ _('Offline') ]) ],
					[ _('Service Provider'), isp ? this.ispTag(isp) : '-' ],
					[ _('Interface'), data.netLabel(ui.interface) ],
					[ sta ? _('WiFi Network') : _('Port'), E('a', { 'href': L.url('admin/settings/internet') }, [ sta ? `${sta.ssid || '-'} · ${sta.radio?.band || ''}` : (lower.name || ui.device || '-') ]) ],
					[ _('Protocol'), (ui.proto || '-').toUpperCase() ],
					[ _('IPv4 Address'), this.addr((ui['ipv4-address'] || [])[0]?.address, 4) ],
					[ _('IPv6 Address'), this.addr(ip6, 6, true) ]
				])),
				cui.section(_('Connection'), cui.kv([
					[ _('Throughput'), rate ? E('span', {}, [ E('span', { 'class': 'u-down' }, [ '↓ ', data.fmtRate(rate[0]) ]), '  ', E('span', { 'class': 'u-up' }, [ '↑ ', data.fmtRate(rate[1]) ]) ]) : '-' ],
					[ _('Latency'), ms(lat) ],
					[ _('Packet Loss'), lossNow == null ? '-' : `${+lossNow.toFixed(1)}%` ],
					[ _('Internet Uptime'), uptime24 == null ? '-' : `${+uptime24.toFixed(2)}%` ],
					[ _('Connected For'), ui.uptime ? data.fmtDuration(ui.uptime) : '-' ]
				]), { extra: level ? E('span', { 'class': level == 'good' ? 'u-dok' : 'u-dwarn' }, [ latency.fmt.label(level) ]) : null }),
				sta ? cui.section(_('Physical & Link Details'), cui.kv([
					[ _('Signal'), sta.signal != null ? `${sta.signal} dBm${data.signalLevel(sta.signal) ? ` · ${data.signalLevel(sta.signal).word}` : ''}` : '-' ],
					[ _('Channel'), sta.channel ?? '-' ],
					[ _('Link Rate'), sta.link?.rx?.rate ? `${data.fmtKbit(sta.link.rx.rate)} / ${data.fmtKbit(sta.link.tx?.rate)}` : '-' ]
				])) : cui.section(_('Physical & Link Details'), cui.kv([
					[ _('Speed'), lower.speed ? ok(lower.speed) : '-' ],
					[ _('Duplex'), lower.duplex || '-' ]
				])),
				targets.length ? cui.section(_('SLA Monitor'), targets.map((t, i) => E('div', { 'class': 'u-sla' }, cui.kv([
					[ _('Verification Server %d').format(i + 1), E('span', {}, [ E('i', { 'class': `u-sla-dot${t.current == null ? ' off' : ''}` }), ' ', `${t.method == 'tcp' || t.probe == 'tcp' ? 'TCP' : 'Ping'} (${t.host})` ]) ],
					[ _('Latency'), ms(t.current) ],
					[ _('Availability'), avail[i] == null ? '-' : `${+avail[i].toFixed(2)}%` ]
				]))), { extra: up24.length ? (passing ? ok(_('Passing')) : warn(_('Degraded'))) : null }) : '',
				q ? cui.section(_('Capacity'), cui.kv([
					[ _('ISP Download Capacity'), data.fmtKbit(q.download) ],
					[ _('ISP Upload Capacity'), data.fmtKbit(q.upload) ]
				])) : ''
			]);
		});
	},

	/* Smart Queues (sqm-scripts, cake): cake serves sparse, latency-sensitive
	   flows (calls, games, DNS) ahead of bulk transfers, so the card shows
	   those kinds of traffic. Hidden when sqm-scripts is not installed. */
	qosCard() {
		const qs = uci.sections('sqm', 'queue');

		if (!this.haveSqm)
			return '';

		const q = qs.filter((x) => x.enabled == '1')[0];
		const mbit = (k) => (+k > 0 ? String(Math.round(+k / 100) / 10) : '-');
		const kinds = [ [ 'phone-call', _('Voice calls') ], [ 'video', _('Video calls') ], [ 'gamepad-2', _('Gaming') ], [ 'globe', _('DNS and browsing') ] ];

		return E('section', { 'class': 'u-box u-console' }, [
			E('a', { 'class': 'u-kv u-wspeed-h', 'href': L.url('admin/settings/internet') }, [ E('span', {}, [ _('Traffic Prioritization') ]),
				E('span', {}, [ q ? _('Active') : _('Off'), cui.icon('chevron-right') ]) ]),
			E('div', { 'class': 'u-dqos' }, kinds.map(([ i, t ]) => E('span', { 'class': `u-dqos-i${q ? '' : ' off'}`, 'data-tip': t, 'aria-label': t }, [ cui.icon(i) ]))),
			E('div', { 'class': 'u-wspeed-l' }, [ q
				? _('Smart Queues on %s: ↓ %s, ↑ %s Mbit/s. Calls and games go first when the line is busy.').format(q.interface || '?', mbit(q.download), mbit(q.upload))
				: _('Turn on Smart Queues so calls and games stay smooth when the line is busy.') ])
		]);
	},

	handleSave: null,
	handleSaveApply: null,
	handleReset: null
});
