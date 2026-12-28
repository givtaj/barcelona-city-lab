# City foundation and optional experiences

The city is the reusable foundation. Living Port Vell and Shade simulator are
independent experiences. Each owns its overlays and input or animation work
until switched off. The city model, camera, lighting and navigation remain
owned by the base viewer.

## Structure

```text
app/                                  Route and global presentation
components/city/city-lab.tsx           Composition root: city + available experiences
components/city/shade-tools.tsx        Lazy editing UI, viewpoints and local save
components/city/shade-map*.{ts,tsx}    Heatmap, ranked sites and preview controls
components/experiences/               Generic switches and feature status
lib/city/                             Cesium, model loading, camera, overlay adapter
lib/city/model-layer.ts                Model-local groups, labels and input rays
lib/city/model-surface.ts              A scoped vector drawing on the model plane
lib/experiences/types.ts               Renderer-independent capability contract
lib/experiences/manager.ts             Lazy loading, activation, cleanup, failure isolation
features/registry.ts                   Explicit list of available experiences
features/living-port-vell/index.ts     Connects harbor state to its owned overlay
features/living-port-vell/simulation.ts Pure, deterministic movement model
features/shade-simulator/              Editor, constraints, solar model and geometry
scripts/ + models/                    Independent Blender/source-data pipeline
public/models/barcelona/              Exported city assets
public/shade/                          Optional geometry, inventory and solar data
tests/                               Architecture, lifecycle, simulation checks
```

The composition root is the only place that connects the feature registry with
the city. Core modules never import a feature. Features do not import each other,
Cesium, or the application shell. The harbor simulation has no browser or
renderer dependency. The current import boundaries are checked by `npm test`.

## Ownership and lifetime

1. The default waterfront opens with both experiences **off**. The city shell
   enables Shade simulator for the three [README views](#readme-views).
   The registry alone never loads an experience.
2. Enable lazily imports the entry point. Loaders can use an AbortSignal to
   cancel pending reads on disable, failure or disposal. A generation token
   rejects stale results after re-enable. Mount is synchronous.
3. The manager supplies `createLayer()` for geographic markers and paths,
   `createModelLayer()` for model-space groups, labels and input, and
   `onFrame()` for managed animation. An experience that can start in 2D
   sets up its layers in `onSceneReady()`. This runs immediately if the scene
   is ready or once it loads. Disabling the experience cancels pending callbacks.
   The feature cannot access the raw Cesium viewer, base model, global clock,
   lighting or camera.
4. A feature uses its own logical time. Frame deltas are capped at 0.1 seconds
   after background pauses. No catch-up burst is attempted.
5. Disable cancels managed frames and disposes owned layers, including resources
   created before a mount error. Feature-specific cleanup also runs. Both the
   manager and the renderer adapter tolerate repeated disposal.
6. Import, mount, input and frame errors are shown on that experience. Other experiences
   keep their own scopes. The city shell disposes the manager before the viewer
   on reload/unmount; a base renderer error also stops all experiences.

Disabling does not move the camera or clear any shared scene collection. The
downloaded JavaScript can remain in the browser's module cache; active scene and
animation resources are released. Re-enabling creates a fresh simulation.

Optional modules must allocate scene/frame work through their context. The
current contract does not expose arbitrary timers, global listeners, network
feeds, or asynchronous mounting. Add scoped support when a concrete feature
needs it, with teardown and cancellation tests. This is a code boundary, not a
security sandbox for untrusted plugins.

## Living Port Vell

Use **Experiences → Living Port Vell** to enable or disable the preview. Select
the existing **Port Vell** destination and zoom in to inspect the three route
loops. Camera changes remain explicit navigation actions.

The starter shows 12 boat markers, three illustrative berth markers (B1–B3), and
authored routes. Marker symbols draw above the scene for legibility; they are not
physical boat meshes. Teal means arriving, gold docked, and blue departing. Routes were checked
against the local mapped water source; the movement is synthetic. The 48 boats
baked into the original GLB remain scenery and are not controlled by this module.

`sampleHarbor(time)` is a deterministic TypeScript function. The viewer can
replay its routes without a server or a live AIS feed. The simulation omits
berth queues and collision avoidance.

## Shade simulator

The composition root loads the controls, simulation and local data under the
manager's activation check. The panel subscribes to editor snapshots. Camera
requests go through the city shell. While enabled, city destinations select
nearby usable ground and preserve the design and time. A wide map tap looks
for space for the default roof. A close tap measures the chosen point.

The model layer shares the GLB's east, north, up transform. It converts camera
rays back into model metres and captures just the gestures claimed by the
editor. Roof picking and dragging use the roof plane to retain the grab
offset. New placements target the pavement. Pointer capture, listeners,
labels, view callbacks and geometry belong to that layer. The renderer reuses
geometry for rigid transforms. The field near the camera uses a single
translucent plane with buffered canvas textures. The feature supplies
model-space vector paths, so overlapping shadows share one opacity. The
renderer updates the local field as the camera moves. When paused and still,
the editor needs no continuous animation loop.

The panel saves a single layout to browser storage only on explicit request.
The feature validates dimensions, positions, mapped obstacles and overlap on restore.
It also accepts valid roof arrays from the original Universitat save slot.
Restoring a layout requires an explicit action. Designs stay in the browser
and leave the city's assets unchanged.
See the [study and verification notes](verification/2026-12-28-shade-simulator.md)
for the geometry, assumptions and a reproducible experiment.

The heatmap is a second view of the same editor. The map request starts only on
entry and can fail or be cancelled independently. `ShadePlanner` holds the
decoded survey until disposal. It subtracts the current roofs from a copy of
the exposure grid, then ranks candidate sites against the same layout. Changing
the time or search area reuses the loaded records. The walking survey loads
when **Pedestrians** is selected in the app or by a link. Switching goals or
closing the map cancels a pending download. The traffic layer can fail and
retry while the solar map, benches and playgrounds stay available. The map
and GeoJSON export use the editor’s metre frame and geographic transform.

A 3D preview adds a temporary roof and moves the study pin and clock.
Back restores the previous study. Accepting applies one ordinary editor
change. The planner recalculates the shortlist and scores when the user
next opens the map. See the
[data format and regeneration steps](shade-data.md) and
[heatmap checks](verification/2026-12-28-shade-heatmap.md).

### README views

The [entry point](../components/city/heatmap-entry.ts) reads `view` on load.
Unknown values keep the waterfront. Each link starts a fresh editor with the
same two example roofs at Universitat.

| Query | Initial view |
| --- | --- |
| `?view=heatmap` | All-day bench map with Platja de la Barceloneta selected |
| `?view=pedestrians` | Citywide midday pedestrian map with **Sun × traffic** selected |
| `?view=passeig-de-gracia` | The midday proposal at 41.38823, 2.17048 in street view with **With canopy** selected at 14:29 |

Both maps defer Cesium and the city model until the visitor enters 3D or
turns off the simulator. The preview matches the pin in the pedestrian
shortlist by location and uses the same camera and clock as **Preview in 3D**.
If the pin drops out of the shortlist, the link opens the midday map.
Returning to the map keeps the selected site, survey and scene.

## Adding another experience

1. Create a sibling folder under `features/` with its own state and `mount(context)`.
2. Register metadata and a dynamic import in `features/registry.ts`. No core viewer
   change is required for existing layer and frame capabilities. An empty
   registry gives a city-only application with no experience switches.
3. Use a layer owned by that mount. Return idempotent cleanup for any feature state.
4. Add meaningful domain tests and run `npm test`, `npm run typecheck`,
   `npm run lint`, and `npm run build`.
5. Verify enable/disable, repeated toggles, navigation afterward, and reload in
   the browser. Extend the shared contract only for a demonstrated new need.

Removing an entry from the registry makes that feature unavailable without
changing the city or its assets. Keeping a registered experience switched off
leaves the same city foundation available for other development.

## Asset separation

The browser reads the GLB and the optional shade files. It never writes to the
Blender scene or its source map. The [model pipeline](building-the-city.md)
can regenerate the scene independently. Changing mapped geometry also requires
rebuilding the [shade data](shade-data.md) in the same coordinate frame.
