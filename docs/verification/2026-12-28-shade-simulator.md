# Shade simulator across the 3D city

## Compare the same roof in three places

1. Enable **Shade simulator** in the default view. Choose **Clear all roofs** in the layout menu to start fresh. Keep 11:00 CEST on 15 July.
2. Select **Plaça de Sant Jaume** and click **At pin**. The building already shades the patch below the proposed roof. Scrub the pin timeline to find when the roof helps.
3. Switch to **Arc de Triomf** and **El Poblenou**, placing a new roof at each pin. **Shade only** reveals the moving shadows. **Find selected canopy** and the selection menu let you revisit a roof. **Save layout** keeps all three placements.
4. Choose **City map** and tap another part of the model. Tap the ground to refine the red pin or click the coordinates to enter a decimal latitude and longitude. Place the next canopy by tapping **Add canopy** and choosing its centre.

| Example pin | Existing source at 11:00 | Additional ground shade at 11:00 | Existing daily shade at pin | Additional daily shade at pin |
| --- | --- | --- | --- | --- |
| Plaça de Sant Jaume | Building | 0.0 m² | 5h 20m | 2h 56m |
| Arc de Triomf | Tree | 9.1 m² | 8h 32m | 0h 14m |
| El Poblenou | Direct sun | 18.0 m² | 0h 42m | 4h 47m |

Every test roof measures 6 × 3 m at 4 m height. Instantaneous **ground area** refers to land within 35 m of the pin. The **daily minutes** refer to a single point 1.2 m above the pin. For instance, a roof can add shade on the ground nearby while the pin itself remains in direct sun. The numbers are estimates for these specific positions and this summer day.

## Try a one-metre change at Universitat

1. Open the viewer and enable **Shade simulator**. It starts with the staggered pair of 12 × 3 m roofs at 4 m height. Choose the **10 m** target.
2. Scrub to **18:15**. The baseline has 7h 26m with at least 10 m of uninterrupted shade somewhere on a single bench during the study day. No bench line is shaded at this instant.
3. Click the roof over A without dragging it. Press **Shift + ↑** four times. This moves the first roof one metre northwest. Both roofs still use a combined 72 m² of fabric.
4. The estimated window increases to **8h 00m**, from 10:27 to 18:27. At 18:15, about **10.5 m** of A is shaded. Select **Shade only** to see the projections, or choose **Save layout** and compare it with another example.

These numbers describe a simulated layout. They do not establish that the specific position is feasible or optimal.

## Design controls

- The default entry opens the worked Universitat example. Entering from a neighbourhood or the city overview starts a blank study. Once enabled, navigation keeps the design and the time. A wide map tap looks for open ground within 60 m where the default roof fits. Close taps and typed coordinates keep the chosen point. The map shows pin and roof markers at city scale. Tap to inspect local shadows.
- Roofs snap to a 25 cm grid. Drag an existing roof, choose **Move** or place one with **At pin**. Up to eight roofs can be distributed across the model. Length ranges from 3 to 16 m, width from 2 to 6 m, height from 2.5 to 6 m and rotation from −90° to +90° relative to the Universitat row. The editor checks the full footprint against the model boundary, water and building rings, tree trunks and other proposals.
- When the model has focus, Shift + arrows move a roof by 25 cm, Enter places or inspects, Escape cancels and Delete removes the selection. Plain arrows orbit the camera. One continuous drag or slider gesture is one undoable change.
- **Top view**, **3D view** and **Close-up** reframe the study. Oblique views test several candidate angles against foreground buildings and trees. Shade only hides the proposed roofs and supplementary tree meshes. Baked GLB scenery remains visible. During placement, additional tree crowns fade so the roof and trunks stay visible. The same shadows apply throughout.
- Saving explicitly writes one design under `barcelona.shade.city.v2`, including pin and selection. Existing valid `barcelona.shade.universitat.v1` arrays are also readable. Selecting an example replaces the current design. Undo restores it. Reloading starts both experiences off.

## Reading the result

Summer daylight spans 09:30–19:30 CEST on 15 July 2026. A horizontal opaque roof at height H casts a translated rectangle at height Z. The horizontal displacement is −(H − Z) times the east and north components of the sun direction divided by its up component. The solar calculation follows the [US Naval Observatory approximation](https://aa.usno.navy.mil/faq/sun_approx). The city lighting and clock remain fixed.

A point is shaded by a building when the ray toward the sun intersects the footprint between its base and top. The calculation preserves holes. Trees project ellipses and narrow stem shadows. The pin timeline samples at one-minute midpoints, with building shade taking priority over tree shade where they coincide. A proposed canopy earns minutes only where both were absent. The local ground estimate samples each projected roof every 25 cm and excludes existing shadows, overlapping earlier proposals, water and out-of-model land.

In the scene, slate marks buildings, green marks trees and teal marks new canopy shade. The pin timeline adds gold for direct sun. At Universitat the bench strips show shaded and sunny sections. The calculation samples existing shade every 12.5 cm along each row, clips the rotated canopy shadows analytically and merges touching or overlapping spans. Each qualifying minute needs one continuous stretch on one bench. The table includes four late minutes at the 6 m target from existing shade alone.

| Example | Two roofs, each | Fabric | At least 6 m | At least 10 m |
| --- | --- | --- | --- | --- |
| No roofs | — | 0 m² | 0h 04m | 0h 00m |
| Centred | 12 × 3 m | 72 m² | 4h 49m | 4h 45m |
| Staggered | 12 × 3 m | 72 m² | 7h 30m | 7h 26m |
| Wider | 9 × 4 m | 72 m² | 8h 32m | 0h 00m |

At 14:00, the wider pair shades 9 m on A and 9 m on B. That is 18 m in total, with no continuous 10 m segment. The display rounds lengths to one decimal place. The threshold is evaluated before display rounding.

## Geometry and data credits

- The coordinate system uses the city's original model metres. A fitted axis through 22 stone bench records points northeast, with the perpendicular pointing northwest. The model-local origin is (−1662.697432, −485.795988) m, approximately 2.164091° E, 41.385636° N in the source geography. The viewer applies the GLB transformation to the geometry and its inverse to cursor rays. This avoids the offset from placing raw geographic coordinates directly on a flat export.
- The estimated segments along that axis are A [−16.25, −1.25], B [4.75, 16.75] and C [19.75, 25.75] m, each 2.25 m northwest of the inventory axis. The first pair is centred on A and B. The staggered and wider examples move A northwest by 1 m and B southeast by 1 m.
- Adapted from Ajuntament de Barcelona, Open Data BCN, Q3 2026 [bench inventory](https://opendata-ajuntament.barcelona.cat/data/dataset/infraestructures-inventari-bancs) and [street trees](https://opendata-ajuntament.barcelona.cat/data/dataset/arbrat-viari). Locations are rounded and the crown shapes are illustrative. The bench estimates also use Institut Cartogràfic i Geològic de Catalunya [2025 orthophotography](https://geoserveis.icgc.cat/servei/catalunya/orto-territorial/wms?service=WMS&version=1.3.0&request=GetMap&crs=EPSG:25831&layers=ortofoto_color_2025&styles=&bbox=430080,4581880,430140,4581932&width=900&height=780&format=image/png) and [2022 AMB LiDAR surface data](https://geoserveis.icgc.cat/servei/catalunya/elevacions-territorial/wms?service=WMS&request=GetCapabilities). These adaptations are credited under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The [existing city sources](../../models/SOURCES.md) include © OpenStreetMap contributors via OpenFreeMap.
- The [data record](../shade-data.md) covers the municipal tree inventories, the ICGC vegetation height model, processing choices, model extent and source licences. These estimates have no field validation.

## Verification on 28 December 2026

- `npm test` passed 55 tests. Type checking, lint, diff checks and the production build passed. Vite flagged a large client chunk and vinext could not statically classify the home route.
- Rebuilding from cached inputs reproduced both compressed files byte for byte. The shipped files passed frame, count, corruption and geometry checks. All eleven shortcuts accept the initial roof. Arbitrary ground sites also worked in each quadrant of the model.
- A separate numerical check sampled 3,440 rays at 1.2 m across 43 locations. Shapely intersections with the clipped vertical extents and direct ray/ellipsoid intersections matched the simulator on 1,605 building, 384 tree and 1,451 direct-sun cases. This compares algorithms using the same inputs and cannot validate the source geometry.
- Chrome against a local Wrangler build exercised the three-site comparison, map and coordinate picks, saving and restoring across locations, pointer and keyboard editing, animation, undo/redo, and simultaneous Living Port Vell. Blocking the panel and inventory separately left the base viewer and harbour available. The inventory failure recovered on retry.
- Touch emulation placed roofs in Poblenou and at a map-picked spot. Viewport checks included 320 × 568, 375 × 667, 390 × 844, 768 × 1024, 844 × 390, 1120 × 730 and 1440 × 900. Physical phones were not tested.
- The original canopy-only benchmark remains in the tests. The original implementation was also checked against independent Shapely intersections for 400 varied canopy layouts. The new totals include existing shade.
- These checks used local servers. Current native and exported model hashes are in the [validation report](../../models/validation.json).
