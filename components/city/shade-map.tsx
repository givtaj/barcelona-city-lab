'use client';
import { useMemo, useState } from 'react';
import {
  ArrowUpRight,
  ArrowLeft,
  ChevronRight,
  Crosshair,
  Download,
  LocateFixed,
  MapPin,
  RotateCw,
  Sun,
  Plus,
  LoaderCircle,
  Footprints,
} from 'lucide-react';
import type { ShadeEditor } from '@/features/shade-simulator';
import {
  summarize,
  windows,
  type TimeWindow,
} from '@/features/shade-simulator/exposure';
import { detailRadius, detailStep } from '@/features/shade-simulator/surface';
import { locations } from '@/features/shade-simulator/locations';
import {
  routeLength,
  type MapLayer,
} from '@/features/shade-simulator/footfall';
import { limit } from '@/features/shade-simulator/placement';
import type { Search } from '@/features/shade-simulator/planner';
import {
  rankAreas,
  searchRadius,
  type Suggestion,
} from '@/features/shade-simulator/priorities';
import { shortlist } from '@/features/shade-simulator/shortlist';
import { geographic, start } from '@/features/shade-simulator/simulation';
import { clock, duration, extra, metres, multiplier } from './shade-format';
import { HeatMapViewport } from './shade-map-viewport';
import { ramp } from './shade-map-drawing';
import './shade-map.css';

type Props = {
  editor: ShadeEditor;
  state: ReturnType<ShadeEditor['getSnapshot']>;
};
type Ready = Props & { search: Search };
const pointLabel = (s: Suggestion) =>
  s.walk
    ? routeLength + ' m walk'
    : s.plot
      ? s.points + ' m² play area'
      : s.points === 1
        ? '1 bench point'
        : s.points + ' bench points';

function Scope({ editor, state, search }: Ready) {
  const { grid, period, near, flow } = search;
  const stats = useMemo(
    () => summarize(grid, period, near, searchRadius, flow),
    [grid, period, near, flow],
  );
  const areas = useMemo(
    () => rankAreas(grid, period, flow),
    [grid, period, flow],
  );
  const areaValue = (a: NonNullable<typeof stats>) =>
    a.walking ? multiplier(a.walking.exposure) : a.share + '%';
  const first = areas[0];
  const threshold = duration((period.to - period.from) * 0.75);
  const place = locations.find((p) => p.point === near);
  return (
    <>
      <div className="need-scope shade-row">
        <MapPin size={16} />
        <select
          aria-label="Heatmap search area"
          value={
            !near
              ? 'city'
              : near === state.pin
                ? 'pin'
                : (place?.id ?? 'custom')
          }
          onChange={(event) => {
            const value = event.target.value;
            const target =
              value === 'pin'
                ? state.pin
                : locations.find((p) => p.id === value)?.point;
            editor.planner.search(period, target);
          }}
        >
          <option value="city">Whole city model</option>
          <option value="pin">Near my pin</option>
          {near && !place && near !== state.pin && (
            <option value="custom">Selected area</option>
          )}
          <optgroup
            label={
              searchRadius +
              (flow
                ? ' m radius · traffic × sun share'
                : ' m radius · in sun ≥ ' + threshold)
            }
          >
            {areas.map((p) => (
              <option key={p.id} value={p.id}>
                {p.stats && areaValue(p.stats) + ' · '}
                {p.name}
              </option>
            ))}
          </optgroup>
        </select>
        <button
          aria-label={near ? 'Search citywide' : 'Search near my pin'}
          title={near ? 'Search citywide' : 'Search near my pin'}
          onClick={() =>
            editor.planner.search(period, near ? undefined : state.pin)
          }
        >
          {near ? <ArrowLeft size={16} /> : <LocateFixed size={16} />}
        </button>
      </div>
      <section
        className="need-summary"
        aria-label="Sun exposure in search area"
      >
        <div className="shade-row">
          <span>
            {flow ? (
              <>
                <Footprints size={15} /> Estimated walking
              </>
            ) : (
              <>
                <Sun size={14} /> Direct sun
              </>
            )}
          </span>
          <span>
            {clock(start + period.from)}–{clock(start + period.to)}
          </span>
        </div>
        {stats?.walking ? (
          <div className="need-stats">
            <div title="Average traffic on sampled routes relative to the network mean">
              <strong>{multiplier(stats.walking.traffic)}</strong>Foot traffic
            </div>
            <div title="Estimated share of walking exposure in direct sun">
              <strong>{stats.walking.share}%</strong>In direct sun
            </div>
          </div>
        ) : stats ? (
          <div className="need-stats">
            <div>
              <strong>{duration(stats.average)}</strong>Average time
            </div>
            <div>
              <strong>{stats.share}%</strong>In sun ≥ {threshold}
            </div>
          </div>
        ) : (
          <p>No mapped pedestrian samples in this area.</p>
        )}
        <div className="need-meta">
          {near ? (
            <>
              {searchRadius} m radius · {stats?.count.toLocaleString('en') ?? 0}{' '}
              samples
            </>
          ) : (
            first.stats && (
              <button
                className="need-leading"
                onClick={() => editor.planner.search(period, first.point)}
                title={
                  'Compare ' +
                  areas.length +
                  ' places in the location menu. Each covers a ' +
                  searchRadius +
                  ' m radius.'
                }
              >
                <span>
                  {flow ? 'Traffic × sun' : 'Top of ' + areas.length + ' areas'}
                </span>
                <b>
                  {first.name} · {areaValue(first.stats)}{' '}
                  <ArrowUpRight size={13} />
                </b>
              </button>
            )
          )}
        </div>
      </section>
    </>
  );
}

function Ranking(props: Ready) {
  const { editor, state, search } = props;
  const { suggestions, selected, near, period } = search;
  const play = search.goal === 'playgrounds';
  const walking = search.goal === 'pedestrians';
  const download = useMemo(
    () =>
      'data:application/geo+json;charset=utf-8,' +
      encodeURIComponent(JSON.stringify(shortlist(suggestions, period))),
    [period, suggestions],
  );
  return (
    <>
      <Scope {...props} />
      <div className="need-heading">
        <div className="shade-row">
          <h2>Canopy suggestions</h2>
          {!!suggestions.length && (
            <a
              className="need-download"
              href={download}
              download={
                'barcelona-' +
                search.goal +
                '-' +
                period.title.toLowerCase().replace(' ', '-') +
                '.geojson'
              }
              title="Download the ranked canopy footprints and shade estimates"
              aria-label="Download suggested sites as GeoJSON"
            >
              <Download size={13} /> GeoJSON
            </a>
          )}
        </div>
        <fieldset
          className="need-goal trial-comparison"
          aria-label="Where to add shade"
        >
          <button
            aria-pressed={walking}
            onClick={() => editor.planner.search(period, near, 'pedestrians')}
          >
            Pedestrians
          </button>
          <button
            aria-pressed={search.goal === 'benches'}
            onClick={() => editor.planner.search(period, near, 'benches')}
          >
            Benches
          </button>
          <button
            aria-pressed={play}
            onClick={() => editor.planner.search(period, near, 'playgrounds')}
          >
            Playgrounds
          </button>
        </fieldset>
        <p>
          {walking
            ? 'Ranked by estimated foot traffic × extra shade per walk. 1× is average traffic.'
            : play
              ? 'Share of play area newly shaded on average. Sunny playgrounds come first.'
              : 'Extra shade summed across bench points for one 6 × 3 m canopy.'}
        </p>
      </div>
      {search.trafficStatus ? (
        <output className="need-empty">
          {search.trafficStatus === 'loading' ? (
            'Loading pedestrian routes…'
          ) : (
            <>
              Couldn’t load pedestrian routes. The sun map is still available.
              <button
                className="need-full"
                onClick={() =>
                  editor.planner.search(period, near, 'pedestrians')
                }
              >
                Retry pedestrian data
              </button>
            </>
          )}
        </output>
      ) : suggestions.length ? (
        <ol className="need-list" aria-label="Ranked canopy sites">
          {suggestions.map((site, i) => (
            <li key={i}>
              <button
                aria-pressed={i === selected}
                onClick={() => editor.planner.choose(i)}
                title={site.street + ' · ' + site.area}
              >
                <span className="need-index">{i + 1}</span>
                <span className="need-row-text">
                  <strong>{site.street}</strong>
                  <span>
                    {site.walk ? (
                      <>
                        <b>{multiplier(site.walk.traffic)} traffic</b> · +
                        {extra(site, period)} shade
                      </>
                    ) : site.plot ? (
                      <>
                        <b>
                          {Math.round(
                            (100 * site.gain) /
                              (site.points * (period.to - period.from)),
                          )}
                          % of {site.points} m²
                        </b>{' '}
                        · +{extra(site, period)}
                      </>
                    ) : (
                      <>
                        <b>+{extra(site, period)}</b> · {pointLabel(site)}
                      </>
                    )}
                  </span>
                </span>
                <ChevronRight size={14} />
              </button>
            </li>
          ))}
        </ol>
      ) : (
        <p className="need-empty">
          No {walking ? 'walking route' : play ? 'playground' : 'bench'}{' '}
          candidate adds shade here in this time window. Try another area or
          time.
        </p>
      )}
      {state.canopies.length >= limit && (
        <p className="shade-help">
          All {limit} roofs are in use. Remove a roof in the editor to try
          another.
        </p>
      )}
      {near && (
        <button
          className="need-full"
          onClick={() => editor.planner.search(period)}
        >
          Show citywide suggestions
        </button>
      )}
      <details className="shade-info need-method">
        <summary>How we rank sites</summary>
        {walking && (
          <>
            <p>
              Pedestrians ranks the extra metres of shade on a {routeLength} m
              walk, multiplied by estimated traffic. We weight each minute by
              the hourly pattern on four Eixample streets. A 6 × 3 m roof at 4 m
              gets credit only when its shadow covers a sunny part of the walk.
            </p>
            <p>
              Traffic is relative to the mapped network average. We model short
              trips between buildings,{' '}
              <a
                href="https://opendata-ajuntament.barcelona.cat/data/dataset/cens-locals-planta-baixa-act-economica"
                target="_blank"
                rel="noreferrer"
              >
                active businesses
              </a>{' '}
              and transit stops. The{' '}
              <a
                href="https://media-edg.barcelona.cat/wp-content/uploads/2026/05/18223335/260518_Pla-Millores-Eixos-Verds-Tancament.pdf#page=17"
                target="_blank"
                rel="noreferrer"
              >
                hourly profile
              </a>{' '}
              is shared across the city. Estimates can miss tourists, events and
              local peaks. The model cannot count individual people.
            </p>
            <p>
              Sun × traffic highlights busy, exposed routes. Foot traffic shows
              estimated use alone. The location menu compares the mean traffic
              exposed to sun in each circle. Dark gaps have no estimate. The
              white line in 3D follows the sampled walk.
            </p>
          </>
        )}
        <p>
          The heatmap estimates direct sun at 1.2 m above pedestrian routes,
          public spaces and seating on 15 July 2026 in Barcelona. On the direct
          sun layer, red means more time in the sun. Dark areas have no sample.
          Buildings, trees and your current roofs all count as shade.
        </p>
        <p>
          Each 3 m cell uses 20-minute samples. Zoom in to see those cells. The
          wider view blends nearby readings.{' '}
          {walking
            ? 'The percentage estimates the share of walking in direct sun.'
            : 'The percentage counts samples exposed for at least 75% of the selected period.'}{' '}
          The location menu compares {searchRadius} m circles around{' '}
          {locations.length} landmarks. These circles can overlap and cover only
          part of each neighbourhood.
        </p>
        {!walking && (
          <>
            <p>
              We compared 6 × 3 m roofs at 4 m height near mapped benches,
              checking the position and rotation. Each minute of extra shade at
              one bench point adds one minute to the score. Two points shaded
              for one hour each count as two hours. Points are at least 1 m
              apart.
            </p>
            <p>
              Playgrounds with at least 75% of their area in direct sun on
              average come first. Within each group we rank by the share of the
              whole play area newly shaded by the same roof. We count 1 m²
              samples at 1.2 m height each minute, then average over the
              selected time. White outlines mark mapped playgrounds. Street
              labels come from nearby bench records. Play equipment is not
              mapped.
            </p>
          </>
        )}
        <p>
          We show up to five sites, spaced at least {near ? '50' : '500'} m
          apart. Mint squares mark your layout. We screen out mapped traffic
          lanes, buildings, water and tree conflicts. These estimates omit
          temperature, live counts and some obstacles. Check permissions and
          feasibility on site.
        </p>
        <p>
          GeoJSON downloads the current proposals as roof footprints with their
          estimated gains. Each roof is scored separately against your layout.
        </p>
      </details>
    </>
  );
}

function MapStage({ editor, state, search }: Ready) {
  const { period, near, suggestions, selected } = search;
  const [mode, setMode] = useState<MapLayer>('priority');
  const layer = search.flow ? mode : 'sun';
  const site = suggestions[selected];
  const full = state.canopies.length >= limit;
  return (
    <section
      className="need-atlas"
      aria-label="Shade need heatmap"
      onKeyDownCapture={(event) => {
        if (event.key === 'Escape') editor.closeHeatmap();
      }}
    >
      <header className="need-top">
        <fieldset className="need-periods" aria-label="Exposure time window">
          {windows.map((w) => (
            <button
              key={w.title}
              aria-pressed={period === w}
              title={
                clock(start + w.from) + '–' + clock(start + w.to) + ' CEST'
              }
              onClick={() => editor.planner.search(w, near)}
            >
              {w.title}
            </button>
          ))}
        </fieldset>
        <div
          className="need-scale"
          aria-label={
            layer === 'sun'
              ? 'Direct sun colour scale'
              : 'Walking intensity colour scale'
          }
        >
          {search.flow ? (
            <select
              aria-label="Heatmap layer"
              value={mode}
              onChange={(e) => setMode(e.target.value as MapLayer)}
            >
              <option value="priority">Sun × traffic</option>
              <option value="traffic">Foot traffic</option>
              <option value="sun">Direct sun</option>
            </select>
          ) : (
            <span>Direct sun</span>
          )}
          <span>{layer === 'sun' ? '0h' : 'Low'}</span>
          <i style={{ background: ramp }} />
          <span>
            {layer === 'sun' ? (period.to - period.from) / 60 + 'h' : 'High'}
          </span>
        </div>
      </header>
      <HeatMapViewport
        editor={editor}
        search={search}
        roofs={state.canopies}
        layer={layer}
      />
      <div className="need-callout">
        {site ? (
          <>
            <span className="need-index">{selected + 1}</span>
            <div className="need-site" aria-live="polite">
              <strong>{site.street}</strong>
              <span>{site.area}</span>
            </div>
            <div className="need-benefit">
              <strong>+{extra(site, period)}</strong>
              <span>
                {site.walk
                  ? 'per walk · ' + multiplier(site.walk.traffic) + ' traffic'
                  : site.plot
                    ? 'average shade'
                    : 'across ' + pointLabel(site)}
              </span>
            </div>
            <button
              className="button"
              disabled={full}
              onClick={() => editor.previewSite()}
            >
              {full ? 'Layout full' : 'Preview in 3D'}{' '}
              <ArrowUpRight size={16} />
            </button>
          </>
        ) : search.trafficStatus ? (
          <span>
            {search.trafficStatus === 'loading'
              ? 'Loading pedestrian routes…'
              : 'Pedestrian data unavailable · Showing direct sun'}
          </span>
        ) : (
          <>
            <span>No suitable sites nearby</span>
            <button
              className="button"
              onClick={() => editor.planner.search(period)}
            >
              Search citywide
            </button>
          </>
        )}
      </div>
      <footer>
        <span>
          15 Jul 2026 · {clock(start + period.from)}–{clock(start + period.to)}{' '}
          CEST
        </span>
        <span>
          <a
            href="https://www.openstreetmap.org/copyright"
            target="_blank"
            rel="noreferrer"
          >
            © OpenStreetMap contributors
          </a>{' '}
          ·{' '}
          <a href="https://openmaptiles.org/" target="_blank" rel="noreferrer">
            © OpenMapTiles
          </a>{' '}
          ·{' '}
          <a
            href="https://opendata-ajuntament.barcelona.cat/data/dataset/infraestructures-inventari-bancs"
            target="_blank"
            rel="noreferrer"
          >
            Open Data BCN
          </a>{' '}
          ·{' '}
          <a
            href="https://www.icgc.cat/ca/Geoinformacio-i-mapes/Dades-i-productes/Elevacions/Elevacions-territorial/Models-dalcaries"
            target="_blank"
            rel="noreferrer"
          >
            ICGC
          </a>
        </span>
      </footer>
    </section>
  );
}

export function ShadeMap({
  editor,
  state,
  slot,
}: Props & { slot: 'panel' | 'stage' }) {
  const search = state.map;
  if (!search) return null;
  if (search.status === 'ready') {
    const props = { editor, state, search };
    return slot === 'panel' ? <Ranking {...props} /> : <MapStage {...props} />;
  }
  if (slot === 'stage')
    return (
      <div className="need-atlas need-wait" aria-live="polite">
        {search.status === 'loading' ? (
          <>
            <LoaderCircle className="spin" />
            Opening shade heatmap…
          </>
        ) : (
          <>
            <p>The shade heatmap could not load.</p>
            <button
              className="button"
              onClick={() => void editor.openHeatmap()}
            >
              <RotateCw size={15} /> Try again
            </button>
          </>
        )}
      </div>
    );
  return (
    <p className="shade-help">
      Return to the 3D editor at any time. Your layout stays in place.
    </p>
  );
}

export function HoursBar({
  editor,
  period,
}: {
  editor: ShadeEditor;
  period: TimeWindow;
}) {
  return (
    <section
      className="shade-clock hours-bar"
      aria-label="Sun hours around the pin"
    >
      <div>
        <strong>Direct sun · 1.2 m</strong>
        <small>
          {clock(start + period.from)}–{clock(start + period.to)} CEST
        </small>
      </div>
      <div className="need-scale">
        <span>0h</span>
        <i style={{ background: ramp }} />
        <span>{(period.to - period.from) / 60}h</span>
      </div>
      <button className="button" onClick={() => editor.toggleHours()}>
        <Sun size={15} />
        Time of day
      </button>
    </section>
  );
}

export function TrialTools({
  editor,
  state,
  site,
}: Props & { site: Suggestion }) {
  const { latitude, longitude } = geographic(site.pin);
  const search = state.map;
  if (search?.status !== 'ready') return null;
  const { period } = search;
  const mean = (minutes: number) =>
    site.plot
      ? (minutes / (period.to - period.from)).toFixed(1) + ' m²'
      : duration(Math.round(minutes / site.points));
  return (
    <>
      <div className="shade-row trial-actions">
        <button onClick={() => editor.returnToMap()}>
          <ArrowLeft size={14} /> Heatmap
        </button>
        <button className="primary" onClick={() => editor.acceptSite()}>
          <Plus size={16} /> Add to layout
        </button>
      </div>
      <div className="need-heading trial-name">
        <h2>{site.street}</h2>
        <p>{site.area}</p>
      </div>
      <fieldset
        className="trial-comparison shade-row"
        aria-label="Compare the suggested canopy"
      >
        <button
          aria-pressed={!state.withTrial}
          onClick={() => state.withTrial && editor.compareSite()}
        >
          Before
        </button>
        <button
          aria-pressed={state.withTrial}
          onClick={() => !state.withTrial && editor.compareSite()}
        >
          With canopy
        </button>
      </fieldset>
      <section
        className="need-summary trial-summary"
        aria-label="Estimated canopy benefit"
      >
        <div className="shade-row">
          <span>{period.title} · extra shade</span>
          <strong>+{extra(site, period)}</strong>
        </div>
        {site.walk ? (
          <>
            <p>
              Per {routeLength} m walk from {clock(start + period.from)} to{' '}
              {clock(start + period.to)}. Estimated foot traffic is{' '}
              <strong>{multiplier(site.walk.traffic)}</strong> the network
              average.
            </p>
            <div className="need-meta">Average distance in direct sun</div>
            <div className="trial-delta">
              {metres(site.walk.before)} →{' '}
              <b>{metres(site.walk.before - site.walk.added)}</b>
            </div>
          </>
        ) : (
          <>
            <p>
              {site.plot ? 'Average over a ' : 'Across '}
              {pointLabel(site)} from {clock(start + period.from)} to{' '}
              {clock(start + period.to)}.
            </p>
            <div className="need-meta">
              {site.plot
                ? 'Average play area in direct sun'
                : 'Average direct sun per point'}
            </div>
            <div className="trial-delta">
              {mean(site.exposed)} → <b>{mean(site.exposed - site.gain)}</b>
            </div>
          </>
        )}
      </section>
      <p className="shade-help">
        {site.walk ? 'The white line follows the sampled walk. ' : ''}
        The red pin marks the{' '}
        {site.walk
          ? 'path sample'
          : site.plot
            ? 'play area sample'
            : 'bench point'}{' '}
        with the largest gain. This roof adds {duration(site.pinGain)} of shade
        there during this period.
        {site.plot ? ' Check equipment and access on site.' : ''}
      </p>
      <button
        className="trial-focus"
        onClick={() => {
          editor.setTime(site.minute);
          editor.view('street');
        }}
      >
        <Crosshair size={13} /> Revisit {clock(site.minute)} ·{' '}
        {latitude.toFixed(5)}, {longitude.toFixed(5)}
      </button>
      {state.heatPeriod && (
        <section
          className="need-summary trial-summary"
          aria-label="Direct sun at the pin"
        >
          <div className="shade-row">
            <span>
              <Sun size={14} />
              Direct sun at pin
            </span>
            <strong>
              {duration(site.pinSun - (state.withTrial ? site.pinGain : 0))}
            </strong>
          </div>
          <p>
            Colours show direct sun within {detailRadius} m of the pin, sampled
            every {detailStep} m on open ground. White dots mark benches.
          </p>
          <div className="need-meta">
            The map uses 20-minute samples. The pin and site totals use
            one-minute samples.
          </div>
        </section>
      )}
    </>
  );
}
