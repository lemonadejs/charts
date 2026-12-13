/**
 * <Chart /> hierarchy renderers — tree-based partitions. The first
 * series' points are NODES `{ name, value, parent? }` (no parent = a
 * root); a node's total is its own value plus its descendants'.
 *   - sunburst: radial partition (rings by depth) — treemap's radial cousin
 *   - icicle: rectangular partition (rows by depth)
 * Children inherit their root ancestor's colour, lightened per depth.
 */
import { css, html, type View } from 'lemonadejs';
import type { Model, NormPoint, RenderCtx } from './model';
import { annulus, dataWarn, lerpColor, polar, sector, textOn } from './helpers';

interface TNode { p: NormPoint; i: number; children: TNode[]; total: number; depth: number; }

/** Build the forest from the flat parent-named points; returns roots + depth.
 *  The data it cannot draw as given is reported in dev builds (#73): a parent
 *  that is not a node (the node is drawn as a root), a
 *  parent name that two nodes share (the first one takes the children, as
 *  the first of duplicate keys claims the entry), a parent cycle (cut at its
 *  first node in data order, which becomes a root) and a node of total 0
 *  (it has no area: not drawn). */
const buildTree = (m: Model): { roots: TNode[]; levels: number } => {
    const pts = m.series[0] ? m.series[0].points : [];
    const nodes: TNode[] = [];
    pts.forEach((p, i) => { if (!p.gap && (p.name || p.value > 0)) nodes.push({ p, i, children: [], total: 0, depth: 0 }); });
    const byName = new Map<string, TNode>();
    const dup = new Set<string>();
    for (const n of nodes) if (n.p.name) { if (byName.has(n.p.name)) dup.add(n.p.name); else byName.set(n.p.name, n); }
    const kind = m.type;
    const parentOf = new Map<TNode, TNode>();
    const roots: TNode[] = [];
    for (const n of nodes) {
        const par = n.p.parent ? byName.get(n.p.parent) : undefined;
        if (par && par !== n) { par.children.push(n); parentOf.set(n, par); } else roots.push(n);
        if (!dataWarn || !n.p.parent) continue;
        if (!par) dataWarn(kind + ': the parent "' + n.p.parent + '" of "' + (n.p.name || '#' + (n.i + 1)) + '" is not a node — drawn as a root');
        else if (dup.has(n.p.parent)) dataWarn(kind + ': two nodes are named "' + n.p.parent + '" — their children go to the first one');
    }
    let levels = 0;
    const seen = new Set<TNode>();
    const visit = (n: TNode, depth: number): number => {
        seen.add(n);
        n.depth = depth;
        levels = Math.max(levels, depth + 1);
        let t = Math.max(0, n.p.value);
        for (const c of n.children) t += visit(c, depth + 1);
        n.total = t;
        return t;
    };
    for (const r of roots) visit(r, 0);
    // nodes no root reaches hang off a parent cycle: cut each cycle at its
    // first node in data order, which becomes a root
    for (const n of nodes) {
        if (seen.has(n)) continue;
        const path: TNode[] = [];
        let c: TNode | undefined = n;
        while (c && !path.includes(c)) { path.push(c); c = parentOf.get(c); }
        if (!c) continue;
        const loop = path.slice(path.indexOf(c));
        const cut = loop.reduce((a, b) => (b.i < a.i ? b : a));
        const par = parentOf.get(cut)!;
        par.children.splice(par.children.indexOf(cut), 1);
        parentOf.delete(cut);
        roots.push(cut);
        visit(cut, 0);
        if (dataWarn) dataWarn(kind + ': a parent cycle (' + loop.map((x) => x.p.name).join(' → ') + ') — cut at "' + cut.p.name + '", drawn as a root');
    }
    if (dataWarn) for (const n of nodes) if (n.total <= 0) dataWarn(kind + ': "' + (n.p.name || '#' + (n.i + 1)) + '" has a total of 0 — no area, not drawn');
    return { roots: roots.filter((r) => r.total > 0), levels: Math.max(levels, 1) };
};

/** At least one node with an area to draw (index.ts hasData). */
export const hasTree = (m: Model): boolean => buildTree(m).roots.length > 0;

/** A node's colour: its root ancestor's, lightened as depth grows. */
const shade = (rootColor: string, depth: number): string =>
    depth === 0 ? rootColor : lerpColor(rootColor, '#ffffff', Math.min(0.55, depth * 0.22));

/* ----- sunburst (radial partition) ----- */
export const sunburstChart = (m: Model, ctx: RenderCtx): View => {
    const { roots, levels } = buildTree(m);
    const RMAX = 48; // labels sit inside the rings, so nearly the full box
    const RIN = 7;
    const step = (RMAX - RIN) / levels;
    const cells: View[] = [];
    const labels: View[] = [];

    const place = (n: TNode, start: number, end: number, rootColor: string): void => {
        const rIn = RIN + n.depth * step;
        const rOut = rIn + step - 0.5;
        const color = shade(rootColor, n.depth);
        const spanA = end - start;
        const tip = (ev: MouseEvent): void => ctx.showTip(ev, n.p.name || '—', [{ name: '', value: ctx.fmt(n.total), color }]);
        cells.push(html`<path class="lm-chart-sun-cell" fill-rule="evenodd"
            d="${spanA >= 359.9 ? annulus(rOut, rIn) : sector(start, end, rOut, rIn)}"
            style="${css({ fill: color })}"
            onmousemove="${tip}" ontouchstart="${tip}" onmouseleave="${ctx.hideTip}"
            onclick="${() => ctx.fire(n.p, 0, n.i)}" />`);
        if (m.labels && spanA > 15 && n.p.name) {
            const [x, y] = polar((start + end) / 2, (rIn + rOut) / 2);
            labels.push(html`<span class="lm-chart-sun-label" style="${css({ left: x.toFixed(2) + '%', top: y.toFixed(2) + '%', color: textOn(color) })}"
                >${n.p.name}</span>`);
        }
        // children split the parent's span by their totals; a parent's own
        // value (if any) is the unfilled remainder at the end of its span
        let a = start;
        const base = n.total || 1;
        for (const c of n.children) {
            if (c.total <= 0) continue; // no area: not drawn (#73)
            const w = spanA * (c.total / base);
            place(c, a, a + w, rootColor);
            a += w;
        }
    };

    const totalRoots = roots.reduce((s, r) => s + r.total, 0) || 1;
    let a = 0;
    for (const r of roots) {
        const w = 360 * (r.total / totalRoots);
        place(r, a, a + w, r.p.color);
        a += w;
    }

    return html`<div class="lm-chart-pie-core">
        <div class="lm-chart-pie-area">
            <svg class="lm-chart-pie" viewBox="0 0 100 100" aria-hidden="true">${cells}</svg>
            ${labels}
        </div>
    </div>`;
};

/* ----- icicle (rectangular partition, rows top-down; HTML divs) ----- */
export const icicleChart = (m: Model, ctx: RenderCtx): View => {
    const { roots, levels } = buildTree(m);
    const rowH = 100 / levels;
    const tiles: View[] = [];

    const place = (n: TNode, x0: number, x1: number, rootColor: string): void => {
        const color = shade(rootColor, n.depth);
        const w = x1 - x0;
        const tip = (ev: MouseEvent): void => ctx.showTip(ev, n.p.name || '—', [{ name: '', value: ctx.fmt(n.total), color }]);
        tiles.push(html`<div class="lm-chart-icicle-tile"
            style="${css({ left: x0 + '%', top: (n.depth * rowH) + '%', width: w + '%', height: rowH + '%', background: color, color: textOn(color) })}"
            onmousemove="${tip}" ontouchstart="${tip}" onmouseleave="${ctx.hideTip}"
            onclick="${() => ctx.fire(n.p, 0, n.i)}">${
            w > 7 && n.p.name ? html`<span class="lm-chart-icicle-name">${n.p.name}${
                m.labels ? html` <span class="lm-chart-icicle-val">${ctx.fmt(n.total)}</span>` : false
            }</span>` : false
        }</div>`);
        let a = x0;
        const base = n.total || 1;
        for (const c of n.children) {
            if (c.total <= 0) continue; // no area: not drawn (#73)
            const cw = w * (c.total / base);
            place(c, a, a + cw, rootColor);
            a += cw;
        }
    };

    const totalRoots = roots.reduce((s, r) => s + r.total, 0) || 1;
    let x = 0;
    for (const r of roots) {
        const w = 100 * (r.total / totalRoots);
        place(r, x, x + w, r.p.color);
        x += w;
    }

    return html`<div class="lm-chart-icicle">${tiles}</div>`;
};
