'use strict';
'require baseclass';

/*
 * Wi-Fi phy limits: which channels a radio may use, and its DFS and
 * 160 MHz capability. Pure computation over the radio's iwinfo and the
 * driver's channel list, so it needs no daemon and no package.
 *
 * Kept from the Channel AI work of luci-cortex, which read the same facts
 * through a phy readout. With no readout the limits are unknown, and DFS
 * is then treated as not usable.
 * Licensed to the public under the Apache License 2.0.
 */

/* Licence-exempt 5 GHz ends here (IN: G.S.R. 1048(E)). No block may reach
 * past it, so never 160 MHz at 163. */
const BAND_EDGE = { IN: 5875 };

/* the 2.4 GHz channels that do not overlap */
const DEFAULT_2G = [ 1, 6, 11 ];

const has160 = (modes) => (modes || []).some((m) => /^(VHT|HE|EHT)160$/.test(m));

return baseclass.extend({
	DEFAULT_2G: DEFAULT_2G,

	/* A radio's entry in a status object, or null */
	radio(st, name) {
		return (st?.radios || []).filter((r) => r.name == name)[0] || null;
	},

	/*
	 * Is this channel a DFS channel? From the per-channel flag when there
	 * is one; otherwise the 5250-5730 MHz range, which needs radar
	 * detection under every regulatory domain this firmware ships.
	 */
	isDfs(r, ch, mhz) {
		const c = (r?.channels || []).filter((x) => x.channel == ch)[0];

		if (c) return !!c.dfs;

		return mhz >= 5250 && mhz <= 5730;
	},

	/* DFS channels may be used: only when a phy readout says so */
	dfsOk: (r) => r?.dfs?.available === true,

	/* 160 MHz may be used: the check passed and iwinfo lists a 160 MHz mode */
	w160Ok: (r, htmodes) => r?.width160?.available === true &&
		(!htmodes?.length || has160(htmodes)),

	/* the top of the licence-exempt 5 GHz band in MHz, or null */
	edge(r, country) {
		if (r && 'band_edge' in r) return r.band_edge ?? null;

		return BAND_EDGE[r?.country || country] || null;
	},

	/* the non-overlapping 2.4 GHz channels */
	default2g: (st) => Array.isArray(st?.default_2g) && st.default_2g.length ? st.default_2g : DEFAULT_2G,

	/* 5 GHz block starts per width, or null: then data.block5() uses its fallback */
	blocks: (st) => (st && typeof st.blocks_5g == 'object' ? st.blocks_5g : null)
});