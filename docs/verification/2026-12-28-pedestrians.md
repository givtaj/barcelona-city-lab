# Where could a canopy help the most walkers?

**Shade simulator → Heatmap → Pedestrians** ranks standard canopies by the extra shade they give a person walking past, multiplied by the estimated use of that route. It covers the [exported city](../../models/SOURCES.md). This is a screening tool for choosing places to visit and measure. The model cannot tell you the number of people who would benefit.

## Try a midday walk

1. Start at the waterfront, turn on **Shade simulator** and open the heatmap. Keep the two example roofs at Universitat. Select **Pedestrians** and **Midday**.
2. Switch between **Foot traffic**, **Direct sun** and **Sun × traffic**. A quiet beach can get much more sun than a busy urban crossing. The combined map shows where demand and sun exposure coincide. The list also considers where a roof would fit and where its shadow would fall.
3. Choose the first suggestion near **Passeig de Gràcia** and select **Preview in 3D**. The white line marks the sampled walk. Compare **Before** with **With canopy** at 14:29, then use **Sun hours** for the full four hours. The red pin marks one especially well-shaded point.
4. Choose **Add to layout**, then return to the map. Each suggestion is scored again against the current roofs. Undo the edit in **3D editor** or keep the layout with **Save layout**. **GeoJSON** exports up to five alternative footprints and their separate estimates.

![Midday heatmap of estimated foot traffic and direct sun across central Barcelona](../media/priority.png)

## First sites to investigate

These results use 15 July 2026 in local summer time. Each row represents a different 10 m section. The traffic ratio is relative to the network mean. Sun and shade are distances averaged over the selected hours, weighted by the shared hourly walking pattern. The app rounds the displayed values.

| Time in Barcelona | Nearest street label | Traffic | Sun before | Sun after | Extra shade |
| --- | --- | ---: | ---: | ---: | ---: |
| 09:30–19:30 | Rambla de Catalunya | 6.55× | 10.00 m | 5.27 m | **4.73 m** |
| 09:30–12:30 | Plaça d'Urquinaona | 10.25× | 10.00 m | 4.51 m | **5.49 m** |
| 12:30–16:30 | Passeig de Gràcia | 10.55× | 9.82 m | 3.76 m | **6.06 m** |
| 16:30–19:30 | Avinguda del Portal de l'Àngel | 9.20× | 10.00 m | 4.61 m | **5.39 m** |

Why does the first site win all day? The second option, near Avinguda de la Reina Maria Cristina, adds slightly more shade per walk (4.76 m). Rambla de Catalunya has higher estimated traffic (6.55× versus 6.20×). Its weighted score is **30.99**, ahead of **29.51**. This small difference could easily reverse with better counts. Accepting the Rambla proposal moves a site near Passeig de Gràcia to the top of the all-day list.

![The proposed canopy, route and red study pin at Passeig de Gràcia](../media/passeig-de-gracia.png)

## Estimating traffic

The [routing script](../../scripts/shade_footfall.py) uses the pinned [OpenStreetMap extract](../../models/source/barcelona.json.gz) and three [Open Data BCN sources](../../NOTICE.md). No individual movement traces enter the model.

- **Network.** Join mapped ground-level footways, pedestrian streets, paths and steps at intersections. Omit links with mapped access restrictions, tunnels, bridges and indoor or elevated routes. Split 27,258 links into 50,102 sections with a target length of 24 m. The largest connected component covers 964.5 km. Steps can connect a route but cannot receive a suggested canopy.
- **Trip ends.** Snap 96,460 positive-height building parts to the nearest network node within 65 m. These are parts before merging. Estimate floor space as footprint area times at least one floor, using 3 m per floor and a 10,000 m² cap per part. Also match 33,755 active street-level premises from the 2024 census within 40 m, plus 872 daytime bus stops and 239 rail or tram access points from the 2021 transport snapshots within 45 m.
- **Assumptions.** Allocate origins 60% to floor space and 40% to transit. Destinations use 60% premises, 20% transit and 20% floor space. Each transit allocation is split equally between bus and rail. These weights are modelling choices.
- **Routes.** Distribute each origin over destinations 50–1,000 m away along the network. Multiply destination weight by `exp(−distance_in_metres / 350)`, normalise per origin and accumulate along shortest paths. Twice average each node’s value with the mean of its neighbours to damp sharp spikes. Divide by the length-weighted mean over positive-flow sections. Store the ratio in steps of 0.05, capped at 12.75×. Zero marks missing data.
- **Time of day.** The [hourly weights](../../features/shade-simulator/footfall.ts) are rounded from the mean pattern of four Eixample streets in the Barcelona Regional chart on [page 17 of the Eixos Verds report](https://media-edg.barcelona.cat/wp-content/uploads/2026/05/18223335/260518_Pla-Millores-Eixos-Verds-Tancament.pdf#page=17). They are `15, 16, 14, 15, 14, 12, 14, 23, 27, 33` for hours centred on 10:00 through 19:00. All routes share this profile. These weights only change the relative importance of each minute.

## From sun exposure to a shortlist

[The solar map](../shade-data.md) measures direct sun at 1.2 m every 20 minutes. We assign eligible 3 m cells the nearest route sample within 4 m, using samples at most 2 m apart. There are 434,847 cells with a traffic estimate. Dark gaps mean insufficient coverage. The traffic layer uses a square-root colour scale that saturates at 4×. The combined layer multiplies traffic by the weighted fraction of time in sun and saturates at 2.5×. Colours saturate for legibility. The ranking still uses the stored traffic ratios.

The area menu compares the mean combined exposure of matched cells within 350 m of each study point. **Foot traffic** is mean relative flow. **In direct sun** is the estimated share of walking exposure in sun over the period, weighted by flow and time of day. This is different from the fraction of cells above a threshold in the [bench and playground comparison](2026-12-28-shade-heatmap.md).

[The search](../../scripts/prepare-pedestrians.mjs) samples ten one-metre intervals along each walk. It tests a 6 × 3 m roof at 4 m in eight orientations and eight positions, including offsets towards the sun. The support centres must be at least one metre from the sampled path and its end tangents. The [shared checks](../../scripts/shade-sites.mjs) screen for modelled obstacles and traffic with a 30 cm margin. Of 22,733 candidate walking sections, 12,878 retain proposals. The generator tested 1,446,656 layouts and kept 25,727 roofs after ten-minute screening and one-minute evaluation.

For each minute, count the one-metre samples that a proposed roof would shade **for the first time**. Buildings, trees and existing canopies get credit first. Average the new shade distance using the hourly weights. Multiply that average by the route traffic ratio to get the [ranking score](../../features/shade-simulator/priorities.ts). Recommendations are at least 500 m apart across the model, or 50 m apart in a local search. These are alternatives drawn from the retained candidates. Adding several estimates together would risk double counting.

**GeoJSON** stores the roof polygon, route samples in longitude/latitude order, time window, traffic ratio, mean sun before and after, extra shade per walk and weighted score. Street labels come from a nearby bench record within 200 m. Use the coordinates to find the actual spot. The [BCN5 file](../../public/shade/pedestrians.bin.gz) shares the BCN4 frame and header layout. It uses one byte per cell followed by JSON with walks, sunny intervals and candidate shade intervals. See the [decoder](../../features/shade-simulator/survey.ts).

## Checks and limitations

A separate NumPy calculation projected all ten samples towards the sun for 600 minutes per retained roof and intersected them with the stored sun intervals. All 154,362,000 sample-minutes agreed. A geometry check found no roof intersections with the mapped traffic exclusions. All tested support centres were at least one metre from the sampled line. These checks use the same input geography.

[Automated tests](../../tests/shade-pedestrians.test.mjs) recast rays for each of the four shortlists and exercise overlapping shade, empty cells, local searches, damaged data and cancellation. The four pedestrian GeoJSON exports downloaded from a local production build matched the calculated features. Desktop and emulated touch checks covered adding a canopy and getting an updated list. The responsive check examined all three goals, four time windows and four search areas at six screen sizes.

**Before choosing a site**, count walkers at different hours, check the timing of existing shade and inspect accessibility, underground services, ownership and permits. Street geometry, traffic patterns and trees can change. Station entrances have different volumes, shops vary in popularity, and tourism or events can reverse the shared pattern. The model omits weather, queues and thermal comfort. It has no site-level field validation.

Map and data credits are in [NOTICE.md](../../NOTICE.md).
