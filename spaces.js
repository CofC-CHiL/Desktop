// ====================================================================
// SPACES
// Draws each address as a shaded space instead of a dot: one space per address per year,
// made from the structures recorded at that address in that year.
// app.js uses this unless the page address ends in ?dots
// The shapes are made the same way as in P8_Build_Spaces_Index, so keep the two in step.
// ====================================================================

export const YEARS = [1888, 1902];
const COLORS = { 1888: [121, 37, 48], 1902: [20, 94, 140] };
const SHADE = 0.4;          // 40% shaded
const MARGIN = 3;           // metres added around the structures
const GAP = 50;             // structures further apart than this (metres) become separate patches of one space
const CLOSE_UP = 5000;      // dots when zoomed out past 1:5,000, spaces when closer in
const CORNERS = 16;         // points used to round off each structure

const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);

// Smallest convex outline around some points, clockwise
function outline(points) {
    const sorted = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const half = (list) => {
        const kept = [];
        for (const p of list) {
            while (kept.length > 1 && cross(kept[kept.length - 2], kept[kept.length - 1], p) >= 0) kept.pop();
            kept.push(p);
        }
        kept.pop();
        return kept;
    };
    return [...half(sorted), ...half(sorted.reverse())];
}

// Whether two convex outlines touch or overlap
function touching(a, b) {
    for (const ring of [a, b]) {
        for (let i = 0; i < ring.length; i++) {
            const p = ring[i], q = ring[(i + 1) % ring.length];
            const nx = q[1] - p[1], ny = p[0] - q[0];
            const along = (r) => r.map(([x, y]) => x * nx + y * ny);
            const s = along(a), t = along(b);
            if (Math.max(...s) < Math.min(...t) || Math.max(...t) < Math.min(...s)) return false;
        }
    }
    return true;
}

// The patches of one space. The map stretches distances away from the equator, so metres are scaled to match.
export function spaceRings(points) {
    const stretch = Math.cosh(points[0][1] / 6378137);
    const near = GAP * stretch, margin = MARGIN * stretch;
    let groups = [];
    for (const p of points) {
        const joined = groups.filter(g => g.some(q => Math.hypot(p[0] - q[0], p[1] - q[1]) <= near));
        groups = [...groups.filter(g => !joined.includes(g)), [p, ...joined.flat()]];
    }
    const shape = (group) => outline(group.flatMap(([x, y]) => Array.from({ length: CORNERS }, (_, i) => {
        const angle = 2 * Math.PI * i / CORNERS;
        return [x + margin * Math.cos(angle), y + margin * Math.sin(angle)];
    })));
    let patches = groups.map(g => ({ g, ring: shape(g) }));
    for (let i = 0; i < patches.length; i++) {
        for (let j = i + 1; j < patches.length; j++) {
            if (touching(patches[i].ring, patches[j].ring)) {
                const g = [...patches[i].g, ...patches[j].g];
                patches = [...patches.filter((_, k) => k !== i && k !== j), { g, ring: shape(g) }];
                i = -1;
                break;
            }
        }
    }
    return patches.map(({ ring }) => [...ring, ring[0]]);
}

const tidy = (text) => String(text ?? '').trim().replace(/\s+/g, ' ');

// records: [{ address, year, x, y }]
export function buildSpaces(records) {
    const spaces = new Map();
    for (const { address, year, x, y } of records) {
        const name = tidy(address);
        if (!name || !Number.isFinite(x) || !Number.isFinite(y)) continue;
        const key = `${year}|${name.toUpperCase()}`;
        if (!spaces.has(key)) spaces.set(key, { name, year: Number(year), points: [] });
        spaces.get(key).points.push([x, y]);
    }
    return [...spaces.values()].map(s => ({ ...s, rings: spaceRings(s.points) }));
}

// Set up the spaces on the map.
// getRecords(year) returns that year's structures. years() returns what the date slider covers:
// the years whose maps fall inside it (seen), and the last map before it starts (presumed, or null).
export async function createSpaces({ view, FeatureLayer, reactiveUtils, pointsLayer, getRecords, years }) {
    let layer = null, highlighted = null, request = 0;
    let wanted = [...YEARS]; // the years ticked in the box on the map. All at first, so that no address is hidden.
    let waiting = null;      // a space chosen before the spaces were ready, to outline once they are

    // --- Box on the map for choosing the year ---
    const box = document.createElement("div");
    box.className = "esri-widget";
    box.style.cssText = "padding:8px 12px;font-size:14px;max-width:330px;line-height:1.35;";
    box.innerHTML = `<b>Spaces</b> ` + YEARS.map(y => `
        <label style="margin:0 0 0 10px;cursor:pointer;color:#1B1E1D;">
            <input type="checkbox" value="${y}" ${wanted.includes(y) ? "checked" : ""}>
            <span class="swatch" style="display:inline-block;width:14px;height:12px;border:2px solid transparent;"></span> ${y}
        </label>`).join("") + `<div class="spaces-years"></div><div class="spaces-note"></div>`;
    const note = (text) => { box.querySelector(".spaces-note").textContent = text; };
    view.ui.add(box, "bottom-left");

    const tick = () => box.querySelectorAll("input").forEach(input => { input.checked = wanted.includes(Number(input.value)); });

    // Solid shading for the years that were seen, a dashed outline for the year that is presumed
    const symbolFor = (year, presumed) => presumed
        ? { type: "simple-fill", color: [...COLORS[year], 0.05], outline: { type: "simple-line", color: [...COLORS[year], 0.9], width: 1.25, style: "short-dash" } }
        : { type: "simple-fill", color: [...COLORS[year], SHADE], outline: null };
    const rendererFor = (presumed) => ({
        type: "unique-value",
        field: "obs_year",
        uniqueValueInfos: YEARS.map(y => ({ value: y, symbol: symbolFor(y, y === presumed) }))
    });

    // Say what the map is showing when some of it is presumed
    const explain = () => {
        const { first, last, seen, presumed, all } = years();
        const range = first === last ? `${first}` : `${first}\u2013${last}`;
        box.querySelector(".spaces-years").textContent = !all.length
            ? `${range}: SHOC has no building data this early. It begins in ${YEARS[0]}.`
            : !wanted.includes(presumed) ? ""
            : !seen.length ? `${range}: SHOC has no building data for these years. Outlined: last seen in ${presumed}, presumed still there.`
            : `${range}: shaded buildings were seen in ${seen.join(" and ")}. Outlined: last seen in ${presumed}, presumed still there.`;
        box.querySelectorAll("label").forEach(label => {
            const year = Number(label.querySelector("input").value), color = `rgba(${COLORS[year]},`;
            const swatch = label.querySelector(".swatch");
            swatch.style.background = year === presumed ? "none" : `${color}0.6)`;
            swatch.style.border = year === presumed ? `2px dashed ${color}0.9)` : "2px solid transparent";
            label.style.opacity = all.includes(year) ? 1 : 0.45;
        });
    };

    let drawnPresumed = null;
    const applyYears = () => {
        explain();
        if (!layer) return;
        const { all, presumed } = years();
        const inRange = (list) => list.filter(y => all.includes(y));
        // If the date slider rules out every ticked year, tick the years it does include
        if (wanted.length && !inRange(wanted).length && all.length) {
            wanted = [...all];
            tick();
        }
        if (presumed !== drawnPresumed) {
            layer.renderer = rendererFor(presumed);
            drawnPresumed = presumed;
        }
        const shown = inRange(wanted);
        layer.definitionExpression = shown.length ? `obs_year IN (${shown.join(",")})` : "1=0";
    };
    const setYears = (years) => {
        wanted = years;
        tick();
        applyYears();
    };
    box.addEventListener("change", () => setYears([...box.querySelectorAll("input:checked")].map(input => Number(input.value))));

    const clear = () => {
        request++;
        waiting = null;
        highlighted?.remove();
        highlighted = null;
    };

    // Outline a space. Without a year, every year's space at that address is outlined.
    async function highlight(address, year = null) {
        clear();
        waiting = layer ? null : { address, year };
        if (!layer || !address) return;
        const mine = request;
        const layerView = await view.whenLayerView(layer);
        const { features } = await layer.queryFeatures({
            where: `UPPER(space_name) = '${tidy(address).toUpperCase().replace(/'/g, "''")}'${year ? ` AND obs_year = ${Number(year)}` : ""}`,
            outFields: ["OBJECTID", "obs_year"],
            returnGeometry: false
        });
        if (mine !== request || !features.length) return;
        // An address found by searching may only exist in a year that isn't ticked
        const years = features.map(f => f.attributes.obs_year);
        if (!years.some(y => wanted.includes(y))) setYears([...wanted, ...years]);
        highlighted = layerView.highlight(features.map(f => f.attributes.OBJECTID));
    }

    async function load() {
        note("Loading spaces...");
        try {
            const records = [];
            for (const year of YEARS) records.push(...await getRecords(year)); // one at a time, to go easy on the server
            const list = buildSpaces(records);
            layer = new FeatureLayer({
                title: "Spaces",
                source: list.map((s, i) => ({
                    attributes: { OBJECTID: i + 1, space_name: s.name, obs_year: s.year, place_count: s.points.length },
                    geometry: { type: "polygon", rings: s.rings, spatialReference: { wkid: 102100 } }
                })),
                objectIdField: "OBJECTID",
                fields: [
                    { name: "OBJECTID", type: "oid" },
                    { name: "space_name", type: "string" },
                    { name: "obs_year", type: "integer" },
                    { name: "place_count", type: "integer" }
                ],
                outFields: ["*"],
                geometryType: "polygon",
                spatialReference: { wkid: 102100 },
                visible: pointsLayer.visible,
                minScale: CLOSE_UP,
                renderer: rendererFor(null)
            });
            applyYears();
            view.map.add(layer, Math.max(view.map.layers.indexOf(pointsLayer), 0)); // under the dots
            await view.whenLayerView(layer);
            pointsLayer.maxScale = CLOSE_UP; // the dots give way to the spaces only once the spaces are ready
            reactiveUtils.watch(() => pointsLayer.visible, visible => { layer.visible = visible; });
            note(view.scale > CLOSE_UP ? "Zoom in to see the spaces" : "");
            if (waiting) highlight(waiting.address, waiting.year).catch(error => console.error("Could not outline the space:", error));
            return list.length;
        } catch (error) {
            console.error("Could not load the spaces:", error);
            layer = null;
            note("Spaces are unavailable, so dots are shown.");
            return 0;
        }
    }

    explain();

    // Fetch the structures the first time someone zooms in
    const ready = reactiveUtils.whenOnce(() => view.scale > 0 && view.scale <= CLOSE_UP).then(load);
    reactiveUtils.watch(() => view.scale > CLOSE_UP, far => {
        if (far) note("Zoom in to see the spaces");
        else if (layer) note("");
    }, { initial: true });

    return {
        ready,
        applyYears,
        highlight,
        clear,
        // Choosing a historic map from a year that has spaces shows only that year's spaces
        matchMap: (year) => { if (YEARS.includes(Number(year))) setYears([Number(year)]); },
        // The spaces under a click, smallest group of structures first
        under: (results) => results.filter(r => layer && r.graphic?.layer === layer)
            .map(r => r.graphic.attributes)
            .sort((a, b) => a.place_count - b.place_count || a.obs_year - b.obs_year)
    };
}
