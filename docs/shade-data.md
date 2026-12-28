# Barcelona shade data

The simulator works inside the [exported city](../models/SOURCES.md), approximately 6.9 × 5.7 km. It loads the geometry and inventory on activation and requests the optional heatmap on first use. The relative traffic layer loads when you select **Pedestrians**. All four layers share the GLB's local east, north and up frame. No location, roof or pin coordinate goes to a map service.

## Buildings, water and model trees

[The surfaces file](../public/shade/surfaces.bin.gz) contains 60,426 positive-height building parts, 424 water polygons and 817 illustrative tree and palm locations. Its mapped content is derived from © OpenStreetMap contributors via OpenFreeMap and OpenMapTiles, release `20260830_080001_pt`. The derived map database is available under the [Open Database License 1.0](https://opendatacommons.org/licenses/odbl/1-0/). See [OSM attribution](https://www.openstreetmap.org/copyright).

The generator reads the same clipped polygons as Blender, retaining courtyard rings, elevated bases, approximate render heights, the 12 m missing-height fallback and the exclusion of 21 nonpositive parts. It replays the deterministic landscape placement in the same three regions, with no export or modification of the GLB. The baked palms and trees use approximate crown envelopes. The simulation omits parapets, balconies and other facade detail.

## Municipal benches and trees

[The inventory file](../public/shade/inventory.bin.gz) adapts Ajuntament de Barcelona, Open Data BCN, third quarter 2026, [bench inventory](https://opendata-ajuntament.barcelona.cat/data/dataset/infraestructures-inventari-bancs) and [street](https://opendata-ajuntament.barcelona.cat/data/dataset/arbrat-viari), [zone](https://opendata-ajuntament.barcelona.cat/data/dataset/arbrat-zona) and [park trees](https://opendata-ajuntament.barcelona.cat/data/dataset/arbrat-parcs). Tree sizing incorporates the Institut Cartogràfic i Geològic de Catalunya (ICGC) [1 m vegetation height model, 2021–2023](https://www.icgc.cat/ca/Geoinformacio-i-mapes/Dades-i-productes/Elevacions/Elevacions-territorial/Models-dalcaries). The adaptations are credited under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).

- There are 11,802 in-bounds active bench records, deduplicated by GIS ID. Outside Universitat they are displayed as points, with no assumed length or direction. Counts omit points falling inside a building at seat height or in water.
- There are 93,820 municipal tree records after clipping, deduplication by tree code and omission of 79 stems within 1.8 m of illustrative model trees. Including the baked trees, the simulator represents 94,637 trees and palms.
- For each inventory stem, the generator samples the ICGC raster in ETRS89 / UTM 31N. It uses the third-highest valid pixel in a 2.5 m radius to reduce sensitivity to isolated spikes. It estimates the equivalent circular radius from nearby high vegetation with limits on spread. Dense or adjacent crowns can affect both estimates.
- 89,445 stems had enough readings. The other 4,375 use median height and radius from at least ten matched stems of the same species, or the tree/palm group median. This is a modelling choice. The sources differ in date, pruning, planting and coverage. Individual crowns and private trees are not surveyed by the app.
- A tree casts shade as a solid ellipsoid plus a narrow stem. Palms have shallower crowns. The stylized rendered foliage is a visual approximation. Sun filtering through leaves, seasons, heat stress, slope, clouds and construction feasibility are outside this model.

## Pedestrian exposure and candidate roofs

[The heatmap](../public/shade/heatmap.bin.gz) combines the inputs above with footways, parks, sand, playgrounds and transport geometry from the same OpenFreeMap release. It includes adapted data from © OpenStreetMap contributors (ODbL 1.0), Ajuntament de Barcelona, Open Data BCN and ICGC (CC BY 4.0). Each downloaded GeoJSON includes attribution.

[The mask generator](../scripts/shade_walks.py) marks plausible pedestrian areas on a 3 m grid. It includes mapped walking routes buffered by 3–4 m, pedestrian areas, playgrounds, recreation grounds, parks, beaches and 6 m around bench points. It removes building interiors, water, mapped vehicle lanes, rail and tram lines, cycleways, steps, sports pitches, tracks and selected restricted land uses. Widths approximate the city model. A coloured cell can still be inaccessible or privately owned. The map can miss narrow paths, unrecorded trees, off-model buildings and structures near the edge.

[The solar calculation](../scripts/prepare-heatmap.mjs) uses the editor's building and tree queries at 1.2 m above each eligible cell centre. Each of 30 samples represents a 20-minute interval on 15 July 2026, from 09:30 through 19:30 CEST. For example, the first ray uses 09:40. The map distinguishes a fully shaded point from missing data. At city scale it blends neighbouring measurements to keep narrow paths visible. Zoom in for individual cells. The statistics always use the underlying samples.

The city model covers 822,722 measured centres. For **Benches** and **Playgrounds**, the exposed share counts centres in direct sun for at least three quarters of the selected period. The location menu compares 350 m circles around the eleven study shortcuts. These are local comparisons. They do not measure exposure for entire administrative neighbourhoods. The **Pedestrians** view weights the local comparison by estimated walking demand.

In a 3D preview, **Sun hours** recasts the same 20-minute rays at 0.5 m spacing within 12 m of the pin. This detail view includes all dry, open ground in the circle so it can resolve individual roof shadows. Only the overview uses the pedestrian mask. Colour fades at the outer edge of the circle. Both views sample sunlight at 1.2 m. The pin and the ranked benefit use the finer, one-minute timeline.

All three shortlists compare a horizontal 6 × 3 m canopy at 4 m. The search uses ten-minute samples to retain promising layouts for each time window, then evaluates their benefit at one-minute intervals. It checks the full roof against building, water, traffic, trunk and low crown geometry with a 30 cm margin, keeps supports away from bench points and omits roof centres within 50 m of the model edge. Equipment, underground utilities, access, clearances, ownership and permits require local review.

- **Benches** use 11,453 dry, open points after consolidating duplicate coordinates and requiring 1 m spacing. The search tries 12 orientations and eight offsets near individual points and close pairs. Each extra minute at one point contributes one point-minute. The count describes GIS locations and does not estimate visitors or seat capacity.
- **Playgrounds** use 55,411 one-square-metre samples across 221 merged playground polygons. Candidate roofs stay within a single polygon and align with either axis of the metre grid. A play area with at least 75% of its sampled surface in direct sun on average takes priority. Within each group, rank depends on the fraction of the full sampled area that gains shade on average. A nearby bench record within 200 m supplies the approximate street label.
- **Pedestrians** compares extra shaded distance along a 10 m walk, weighted by estimated foot traffic. See the [walking model and worked examples](verification/2026-12-28-pedestrians.md).

In the browser, each proposed roof is scored against the current design. A minute already shaded by a building, tree or other roof earns no credit. The map shows up to five non-conflicting options at least 500 m apart citywide or 50 m apart in a local search. These are the strongest retained candidates for the selected goal. The search cannot guarantee a global optimum.

The compressed `BCN4` file begins with the tag and four little-endian 32-bit integers for width, height, cell size in metres and JSON length. Each grid cell is one unsigned 32-bit integer. Bit 30 indicates a measurement and bits 0–29 mark direct sun. Unmeasured cells use codes 0–3 for other land, water, buildings and exclusions. The trailing JSON records the street labels, play areas, sun intervals and incremental shade intervals for shortlisted roofs. See the [decoder](../features/shade-simulator/survey.ts), [ranking](../features/shade-simulator/priorities.ts) and [worked examples](verification/2026-12-28-shade-heatmap.md).

## Rebuild

All four compressed files ship with the project. Rebuild them in a separate checkout if you want to change the model. Follow the [model preparation steps](building-the-city.md) first to generate `models/source/merged-surfaces.json.gz` from the included map. The first run downloads four public CSV archives and reads only the local 7,150 × 5,900 pixel window of the ICGC cloud-optimized GeoTIFF using HTTP ranges. The script checks source hashes and model counts. Use a separate cache folder when testing new releases.

```sh
.venv-model/bin/python -m pip install rasterio==1.4.3 scipy==1.13.1
.venv-model/bin/python scripts/prepare-shade.py work/shade-cache
.venv-model/bin/python scripts/prepare-shade.py work/shade-cache --heatmap
.venv-model/bin/python scripts/prepare-shade.py work/shade-cache --pedestrians
npm test
```

The `--heatmap` command regenerates the sun grid, benches and playground candidates. The `--pedestrians` command uses three additional municipal CSV files for the walking model. Both commands need the geometry and inventory, the clipped map, matching bench archive and Node.js 22.19 or later. Rerun both after changing the solar window, model, inventory, standard canopy or shared site selection rules. The unit tests pin this edition’s results, so review any changed counts or rankings before updating them.

[The builder](../scripts/prepare-shade.py) and [reader](../features/shade-simulator/city.ts) define the two base files. Each is gzip-compressed, little-endian and begins with a version tag and record counts. Horizontal positions are signed 16-bit integers in eighths of a metre. Building heights and bases use centimetres. Tree heights and radii use decimetres. Tree flags identify palm and fallback size. The surface header also records model bounds. A missing or incompatible base layer stops the simulator. A failed heatmap load offers a retry and leaves the 3D editor available.
