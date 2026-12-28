# Barcelona City Lab

**[▶ Play Barcelona City Lab](https://givtaj.github.io/barcelona-city-lab/)** · Free live demo · No installation or sign-in

**If Barcelona had one more shade canopy, where would it help the most people?**

Explore a 3D model of central Barcelona, from the Eixample blocks to the waterfront. Follow boats through Port Vell, design your own canopies, or ask the simulator which busy walks would gain the most shade.

<a href="https://givtaj.github.io/barcelona-city-lab/" aria-label="Launch the Barcelona City Lab live demo">
  <picture>
    <source media="(prefers-reduced-motion: reduce)" srcset="docs/media/waterfront.jpg">
    <img src="docs/media/barcelona-city-lab.webp" width="960" alt="Play Barcelona City Lab. Preview the waterfront, canopies at Universitat and the pedestrian shade map.">
  </picture>
</a>

[Download the 52-second tour](https://github.com/givtaj/barcelona-city-lab/raw/refs/heads/main/docs/media/barcelona-city-lab.mp4) · [See the pedestrian study](docs/verification/2026-12-28-pedestrians.md) · [Open the Blender gallery](models/renders/)

## A day of sun in Barcelona

[Open the live heatmap](https://givtaj.github.io/barcelona-city-lab/?view=heatmap) to compare a full day of sunlight across Barcelona. Blue marks the shadiest spots and red the sunniest. The five markers rank sites by how much extra shade one canopy would give nearby benches.

[![Open Barcelona’s all-day bench heatmap with five canopy sites and Platja de la Barceloneta ranked first](docs/media/barcelona-shade-heatmap.webp)](https://givtaj.github.io/barcelona-city-lab/?view=heatmap)

At **Platja de la Barceloneta** (1), the model estimates **30 h 55 min** of extra shade across 11 bench points. That averages **2 h 49 min per point**. Select a marker and choose **Preview in 3D** to see the proposed canopy.

[Compare the sites by time of day](docs/verification/2026-12-28-shade-heatmap.md#which-site-gets-the-most-additional-shade) · [Full-size screenshot](docs/media/barcelona-shade-heatmap.webp?raw=1)

## Take a walk down Passeig de Gràcia

Open either screenshot to try that view. The pedestrian map loads without the 3D model. The canopy preview needs WebGL 2 and downloads about 25 MB.

| [Midday sun and foot traffic](https://givtaj.github.io/barcelona-city-lab/?view=pedestrians) | [Passeig de Gràcia at 14:29](https://givtaj.github.io/barcelona-city-lab/?view=passeig-de-gracia) |
| --- | --- |
| [![Open the midday heatmap of pedestrian demand and direct sunlight](docs/media/priority.png)](https://givtaj.github.io/barcelona-city-lab/?view=pedestrians) | [![Preview the proposed canopy beside trees on Passeig de Gràcia in 3D](docs/media/passeig-de-gracia.png)](https://givtaj.github.io/barcelona-city-lab/?view=passeig-de-gracia) |
| [Full-size map screenshot](docs/media/priority.png?raw=1) | [Full-size 3D screenshot](docs/media/passeig-de-gracia.png?raw=1) |

In the midday example, a 6 × 3 m roof near **Passeig de Gràcia** reduces the estimated distance in direct sun from **9.8 m to 3.8 m** per 10 m walk. Over the full day, the top site shifts to **Rambla de Catalunya**.

1. On the midday map, compare **Direct sun**, **Foot traffic** and **Sun × traffic**. Pick the first suggested site and select **Preview in 3D**.
2. Switch between **Before** and **With canopy**. Follow the white line to see which part of the 10 m walk gains shade. Scrub the clock or use **Sun hours** to compare the full period.
3. Choose **Add to layout**. Move, rotate or resize the canopy, then reopen the heatmap. The next suggestions take your design into account. **GeoJSON** exports the shortlist for GIS tools.

The model estimates **relative foot traffic** from walking routes, building floor space, active businesses and transit stops. Four Eixample streets supply a shared hourly pattern. The results can help prioritise a field visit. Actual pedestrian counts, local access and construction feasibility still need checking. [Inspect the assumptions and results](docs/verification/2026-12-28-pedestrians.md).

## More to try

- **Design a canopy anywhere on open ground in the model.** Pick a point, type coordinates or start at Universitat. Place up to eight roofs, compare shadows from buildings and trees, and save a layout in your browser. [Try a one-metre change](docs/verification/2026-12-28-shade-simulator.md).
- **Plan for benches or playgrounds.** Compare extra shade at mapped bench points or the share of a playground newly shaded. [Explore the two rankings](docs/verification/2026-12-28-shade-heatmap.md).
- **Watch the harbour.** Select **Port Vell**, enable **Living Port Vell** and zoom in. Twelve simulated boats follow three routes between marked berths.

## Run it locally

Use Node.js 22.19 or later, npm and a browser with WebGL 2. The city model and shade layers ship with the repository. You can run the app without an API key, a database or Blender.

```sh
git clone https://github.com/givtaj/barcelona-city-lab.git
cd barcelona-city-lab
npm ci
npm run dev
```

Open the local address printed in the terminal for the waterfront. To start from a screenshot, append `?view=heatmap` for the all-day bench map, `?view=pedestrians` for the midday walking map or `?view=passeig-de-gracia` for the 3D canopy preview.

## Build on the city

The viewer uses TypeScript, React, CesiumJS and vinext. It covers about 6.9 × 5.7 km of central Barcelona and the waterfront. The shade study models 15 July 2026 from 09:30 to 19:30 CEST, including 60,426 building parts and 94,637 trees and palms.

| To work on | Start here |
| --- | --- |
| The viewer or a new experience | [Architecture](docs/architecture.md) · [Experience registry](features/registry.ts) |
| The sun model, walking network or scoring | [Shade data and rebuild steps](docs/shade-data.md) · [Simulator](features/shade-simulator/) |
| Geometry, façades and renders | [Build the city](docs/building-the-city.md) · [Blender scene](models/barcelona-phase-one.blend) · [GLB](public/models/barcelona/phase-one.glb) |

```sh
npm run typecheck
npm run lint
npm test
npm run build
npm start
```

`npm start` serves the production build locally through Wrangler. The [GitHub Pages workflow](.github/workflows/pages.yml) runs the checks and builds a static version of the same app with `npm run build:pages`. To preview it locally, serve the generated `out/` directory over HTTP.

For a change to the model or rankings, include a reproducible location and time in your pull request. For a visual change, a screenshot or short recording helps.

## Credits and licensing

The original software and documentation use the [MIT license](LICENSE). Original artwork and footage are available under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The geographic databases and source records have separate terms. See [credits and reuse](NOTICE.md) before redistributing data, renders or exports.

Map data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright) under [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/), via [OpenFreeMap](https://openfreemap.org/) and © [OpenMapTiles](https://openmaptiles.org/). Adapted municipal and elevation data © [Ajuntament de Barcelona, Open Data BCN](https://opendata-ajuntament.barcelona.cat/) and [ICGC](https://www.icgc.cat/) under CC BY 4.0. Barcelona City Lab is an independent project.
