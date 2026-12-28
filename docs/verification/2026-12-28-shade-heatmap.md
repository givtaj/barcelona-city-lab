# Barcelona shade heatmap and canopy shortlist

Use **Shade simulator → Heatmap** to compare locations across the exported city. This study uses the existing summer day, 15 July 2026, from 09:30 to 19:30 CEST. The map shows how long a point receives direct sunlight at 1.2 m. The ranking estimates how much additional shade a proposed 6 × 3 m canopy at 4 m could provide.

This walkthrough covers **Benches** and **Playgrounds**. For **Pedestrians**, see the [traffic study](2026-12-28-pedestrians.md).

[![Direct sunlight across Barcelona from 09:30 to 19:30 CEST, with the five top canopy sites for benches](../media/barcelona-shade-heatmap.webp)](../media/barcelona-shade-heatmap.webp?raw=1)

## Try it

1. Open the viewer and enable **Shade simulator** from the default waterfront view. Keep the two example roofs at Universitat for this comparison.
2. Select **Heatmap** and **All day**. Red cells get the longest exposure. Blue cells have the most shade. Dark streets, water and buildings have no measurement. Zoom to inspect the individual 3 m cells.
3. Choose a location from the menu, use **Near my pin** or tap any land location for a 350 m search. Drag to pan, pinch or scroll to zoom, and use **Fit search area** to return. With the map focused, use the arrow keys to pan, plus and minus to zoom, Enter to search the centre and Home to reset the view. **Study here** takes the selected area into the manual editor.
4. Choose **Citywide**, then **Benches** or **Playgrounds**. Select a numbered marker or its row. **Preview in 3D** centres the camera on a point and time where the proposal adds shade. Compare **Before** with **With canopy** using the clock, or select **Sun hours** for the selected period. **Shade only** removes the roof and added tree models from view while retaining their shade. **Time of day** returns to the clock.
5. Choose **Heatmap** to discard the preview or **Add to layout** to keep one editable roof. The regular undo, redo, move, resize and save controls apply. Reopen the heatmap for the next recommendation. Previously shaded minutes cannot earn a second credit.
6. Select **GeoJSON** to download the whole current shortlist. Open it as a vector layer in a GIS. Each polygon is a horizontal roof footprint in longitude, latitude order. The properties include the rank, exposure window, roof dimensions, long-axis bearing clockwise from north, centre and separate before/after estimates for that option. The selected site’s red pin can be offset from the roof centre.

## What the area comparisons show

All-day exposure averages **5 h 29 min** across the 822,722 measured centres. **36%** receive at least 7 h 30 min of direct sun. The same threshold of three quarters of the selected period applies to the other time windows.

| Search scope | All day | Morning | Midday | Afternoon |
| --- | ---: | ---: | ---: | ---: |
| Whole city model | 36% | 46% | 51% | 38% |
| Port Olímpic | 86% | 91% | 91% | 73% |
| Port Vell | 78% | 82% | 85% | 78% |
| Platja del Bogatell | 76% | 81% | 82% | 75% |
| Plaça de la Universitat | 23% | 37% | 43% | 27% |
| Plaça de Sant Jaume | 9% | 19% | 32% | 11% |
| Eixample shortcut | 6% | 17% | 24% | 10% |

The location menu compares **eleven circles** centred on study shortcuts. For example, the Port Olímpic result covers 8,135 measured centres within 350 m of its pin. The circles can overlap. They only describe their sampled surroundings. The map covers the approximately 6.9 × 5.7 km city export. See the [input data and modelling limits](../shade-data.md).

## Which site gets the most additional shade?

For an all-day seating study the top candidate is at Platja de la Barceloneta, centred near 41.38163, 2.19451. It adds 1,855 minutes summed across eleven bench points. That works out to **2 h 49 min per benefiting point** on average. The red pin receives 4 h 27 min of additional shade. The total of 30 h 55 min describes combined exposure across the points. One point shaded for an hour earns the same credit as two points shaded for half an hour each.

| Period in CEST | First bench proposal | Points | Extra shade summed over points |
| --- | --- | ---: | ---: |
| 09:30–19:30 | Platja de la Barceloneta | 11 | 30 h 55 min |
| 09:30–12:30 | Avinguda de la Catedral | 7 | 13 h 50 min |
| 12:30–16:30 | Jardins del Príncep de Girona | 7 | 19 h 42 min |
| 16:30–19:30 | Carrer de Lepant | 9 | 14 h 37 min |

For **Playgrounds**, the all-day leader is near Avinguda del Bogatell, centred near 41.39287, 2.19777. Of the 72 m² sampled inside the play area, an average **16.0 m²** gains shade across the ten-hour period. This covers about 22% of the site. Average area in direct sunlight drops from 69.9 m² to 53.9 m². Switch to **Midday** for a different leader near Plaça de la Revolució de Setembre de 1868, where the model gives 15.8 m², about 47% of a 34 m² play area.

Area exposure and canopy benefit answer different questions. Port Olímpic has the highest all-day exposure share among the shortcuts. The strongest bench proposal within its circle is Moll de Marina, with 11 h 57 min across three points. The Barceloneta roof scores higher because it helps more mapped points.

Use these results for site screening. The bench and playground scores omit weather, visitor demand, slope and play equipment. A field visit must check existing obstructions, access, clearances, ownership and installation constraints.

## Verification

- Node 22.20.0 ran 69 tests with `npm test`. Type checking, lint, formatting checks and the production build passed. Vite flagged a large client chunk and vinext could not statically classify the home route.
- The [generator](../../scripts/prepare-heatmap.mjs) searched 1,621,728 bench layouts and 49,747 playground layouts. It retained 15,758 bench and 456 playground candidates. Of 221 merged playgrounds, 188 had a retained placement. Counts reflect the documented search parameters.
- Regenerating the 2,695,504-byte gzip from the same cached data reproduced SHA-256 `466d98dca5ae83eef6789c176325ee8d8a100e4e28a12bf266043981a3a56096`. The built copy matched. Hashes of the Blender file, GLB, manifest and both input layers were unchanged.
- A separate NumPy calculation projected nearby points toward the sun at every minute, compared them with each roof rectangle and intersected those results with the stored sun intervals. All 53,911,800 bench point-minutes and 69,445,800 playground cell-minutes matched. Shapely checks found no intersections with the traffic exclusions, and all shortlisted play roofs were inside their respective polygons. This checks the calculation using the same inputs. No field validation was performed.
- [Automated tests](../../tests/shade-heatmap.test.mjs) compare distributed grid samples and the detailed 3D surface colours with the ray model. They exercise time filters, local rankings, double counting, the eight-roof limit, corrupt data, cancellation, preview restoration, undo and GeoJSON geometry.
- Chromium against a local Wrangler build exercised the desktop and emulated touch flows. The browser downloaded both GeoJSON files and their features matched the ranked sites. Adding the first bench proposal moved Carrer de Josep Pla to first place, including after reload and restoration. Switching off the simulator left Living Port Vell enabled. Delayed, invalid and failed heatmap responses left the 3D editor available. A retry recovered.
- The layout check covered both goals, four times, four search areas and six screen sizes, including 320 × 568 and 844 × 390. All numbered targets matched their lists, remained unobstructed and had separate centres. The sun-hours view was also checked at narrow tablet and phone sizes. Physical phones were not tested. No deployment was performed.
