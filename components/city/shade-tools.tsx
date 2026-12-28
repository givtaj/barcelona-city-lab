'use client';
import { useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import {
  Crosshair,
  Focus,
  Grid2X2,
  Layers2,
  Layers,
  Map as MapIcon,
  Move,
  Pause,
  Pencil,
  Play,
  Plus,
  Redo2,
  Save,
  Sun,
  Trash2,
  Undo2,
  X,
} from 'lucide-react';
import type { ModelPoint } from '@/lib/experiences/types';
import { ShadeEditor } from '@/features/shade-simulator';
import {
  adjustments,
  limit,
  type Adjustment,
} from '@/features/shade-simulator/placement';
import {
  end,
  geographic,
  start,
  type Layout,
} from '@/features/shade-simulator/simulation';
import { locations } from '@/features/shade-simulator/locations';
import { clock, duration } from './shade-format';
import { HoursBar, ShadeMap, TrialTools } from './shade-map';
import './shade-tools.css';

type Props = {
  controls: unknown;
  slot: 'panel' | 'stage';
  focus: (
    point: ModelPoint,
    heading: number,
    pitch: number,
    range: number,
    animate: boolean,
  ) => void;
};
type Snapshot = ReturnType<ShadeEditor['getSnapshot']>;
type EditorProps = { editor: ShadeEditor; state: Snapshot };

const fields: Record<Adjustment, string> = {
  length: 'Length',
  width: 'Width',
  height: 'Height',
  angle: 'Rotation',
};

function TimeBar({ editor, state }: EditorProps) {
  return (
    <section className="shade-clock" aria-label="Barcelona summer daylight">
      <button
        className="play-sun"
        aria-label={state.playing ? 'Pause daylight' : 'Play daylight'}
        onClick={() => editor.play()}
      >
        {state.playing ? (
          <Pause size={17} fill="currentColor" />
        ) : (
          <Play size={17} fill="currentColor" />
        )}
      </button>
      <div className="shade-date">
        <strong>
          <Sun size={17} />
          {clock(state.minute)}
        </strong>
        <span>15 Jul 2026 · CEST</span>
      </div>
      <div className="shade-scrub">
        <input
          aria-label="Time of day"
          type="range"
          min={start}
          max={end}
          value={state.minute}
          aria-valuetext={clock(state.minute)}
          onChange={(event) => editor.setTime(event.target.valueAsNumber)}
        />
        <div>
          {[start, 720, 870, 1020, end].map((time) => (
            <button key={time} onClick={() => editor.setTime(time)}>
              {clock(time)}
            </button>
          ))}
        </div>
      </div>
    </section>
  );
}

function Results({ editor, state }: EditorProps) {
  const { coverage, daily } = state;
  return (
    <section className="shade-results" aria-label="Shade at seated height">
      <div className="shade-row">
        <strong>Bench shade at 1.2 m</strong>
        <span className="shade-total">
          {coverage.total.toFixed(1)} <small>/ 33 m</small>
        </span>
      </div>
      <div className="bench-baseline">
        {state.existingLength.toFixed(1)} m existing · +
        {Math.max(0, coverage.total - state.existingLength).toFixed(1)} m added
      </div>
      {coverage.rows.map((row) => (
        <div key={row.id} className="bench-line">
          <span>{row.id}</span>
          <div className="bench-meter">
            {row.spans.map(({ from, to }) => (
              <i
                key={from}
                style={{
                  left: ((from - row.from) / (row.to - row.from)) * 100 + '%',
                  width: ((to - from) / (row.to - row.from)) * 100 + '%',
                }}
              />
            ))}
          </div>
          <span>
            {row.shaded.toFixed(1)} / {row.to - row.from} m
          </span>
        </div>
      ))}
      <div className="shade-row shade-target">
        <span>Continuous shade</span>
        <fieldset aria-label="Minimum shaded length on one bench">
          {([6, 10] as const).map((n) => (
            <button
              key={n}
              aria-pressed={state.target === n}
              onClick={() => editor.setTarget(n)}
            >
              {n} m
            </button>
          ))}
        </fieldset>
      </div>
      <div className="shade-score">
        <strong>
          {Math.floor(daily.minutes / 60)}h{' '}
          {String(daily.minutes % 60).padStart(2, '0')}m
        </strong>
        <span>
          with {state.target} m together
          <br />
          on one bench
        </span>
      </div>
      <div className="periods">
        {daily.periods.length
          ? daily.periods.map((period) => (
              <button
                key={period.from}
                onClick={() => editor.setTime(period.from)}
              >
                {clock(period.from)}–{clock(period.to)}
              </button>
            ))
          : 'No qualifying minutes'}
      </div>
    </section>
  );
}

const savedLayoutSlot = 'barcelona.shade.city.v2';
function savedLayout(editor: ShadeEditor) {
  try {
    const value: unknown = JSON.parse(
      localStorage.getItem(savedLayoutSlot) ??
        localStorage.getItem('barcelona.shade.universitat.v1') ??
        'null',
    );
    return editor.validate(value);
  } catch {
    return undefined;
  }
}

const sources = {
  building: 'Building shade',
  tree: 'Tree shade',
  sun: 'Direct sun',
  canopy: 'Canopy shade',
};

function Coordinates({ editor, state }: EditorProps) {
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState<string>();
  const { longitude, latitude } = geographic(state.pin);
  const value = latitude.toFixed(6) + ', ' + longitude.toFixed(6);
  if (!editing)
    return (
      <button
        className="pin-coordinates"
        aria-label="Set pin by coordinates"
        title="Set latitude and longitude"
        onClick={() => setEditing(true)}
      >
        {latitude.toFixed(5)}° N · {longitude.toFixed(5)}° E{' '}
        <Pencil size={11} />
      </button>
    );
  return (
    <form
      className="pin-form"
      onSubmit={(event) => {
        event.preventDefault();
        const raw = new FormData(event.currentTarget).get('coordinates');
        if (typeof raw !== 'string') return;
        const parts = raw
          .trim()
          .split(/[,\s]+/)
          .map(Number);
        if (parts.length !== 2 || !parts.every(Number.isFinite)) {
          setError('Enter latitude, longitude in decimal degrees.');
          return;
        }
        const warning = editor.locate(parts[0], parts[1]);
        setError(warning);
        if (!warning) setEditing(false);
      }}
    >
      <label htmlFor="pin-coordinates">Latitude, longitude</label>
      <div className="shade-row">
        <input
          id="pin-coordinates"
          name="coordinates"
          defaultValue={value}
          required
        />
        <button type="submit">Go</button>
        <button
          type="button"
          aria-label="Cancel coordinates"
          onClick={() => {
            setEditing(false);
            setError(undefined);
          }}
        >
          <X size={14} />
        </button>
      </div>
      {error && <span role="alert">{error}</span>}
    </form>
  );
}

function PinResults({ state, editor }: EditorProps) {
  const { study, existingMinutes, extraMinutes } = state;
  return (
    <section className="pin-results" aria-label="Shade at the pin">
      <div className="shade-row">
        <span>
          <i className="pin-icon" />
          At the pin · 1.2 m
        </span>
        <strong className={study.source}>{sources[study.source]}</strong>
      </div>
      <div className="pin-chart">
        {state.periods.map(({ source, from, to }) => (
          <i
            className={source}
            key={from}
            style={{ width: (100 * (to - from)) / (end - start) + '%' }}
          />
        ))}
        <input
          type="range"
          min={start}
          max={end}
          value={state.minute}
          aria-label="Shade timeline at pin"
          aria-valuetext={clock(state.minute) + ' · ' + sources[study.source]}
          title={state.periods
            .map(
              (p) =>
                clock(start + p.from) +
                '–' +
                clock(start + p.to) +
                ' · ' +
                sources[p.source],
            )
            .join('\n')}
          onChange={(event) => editor.setTime(event.target.valueAsNumber)}
        />
      </div>
      <div className="shade-row pin-hours">
        <span>{duration(existingMinutes)} existing</span>
        <b>+{duration(extraMinutes)} added</b>
      </div>
      {(!state.atSquare || state.trial) && (
        <div className="shade-row near-seats">
          <span>Bench points within 35 m</span>
          <span>
            {study.seats.length ? (
              <>
                {study.shaded} <b>+{study.added}</b> / {study.seats.length}
              </>
            ) : (
              'None mapped'
            )}
          </span>
        </div>
      )}
      {!state.trial && (
        <Coordinates
          editor={editor}
          state={state}
          key={state.pin.u + ',' + state.pin.v}
        />
      )}
    </section>
  );
}

function DesignTools({ editor, state }: EditorProps) {
  const { canopies, selected, mode } = state;
  const savedId = selected?.id ?? canopies[0]?.id;
  const [saved, setSaved] = useState(() => savedLayout(editor));
  const [storageError, setStorageError] = useState(false);
  const matches =
    saved &&
    JSON.stringify(saved.canopies) === JSON.stringify(canopies) &&
    saved.pin.u === state.pin.u &&
    saved.pin.v === state.pin.v &&
    saved.selected === savedId;
  function save() {
    if (!savedId) return;
    try {
      const layout = {
        canopies,
        selected: savedId,
        pin: { u: state.pin.u, v: state.pin.v },
      };
      localStorage.setItem(savedLayoutSlot, JSON.stringify(layout));
      setSaved(layout);
      setStorageError(false);
    } catch {
      setStorageError(true);
    }
  }
  const area = canopies.reduce((sum, c) => sum + c.length * c.width, 0);
  return (
    <>
      <div className="shade-row shade-location">
        <select
          aria-label="Study location"
          value={state.location}
          onChange={(event) => editor.go(event.target.value)}
        >
          <option value="custom" disabled>
            Pinned location
          </option>
          {locations.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
        <button
          type="button"
          aria-label="Undo edit"
          title="Undo edit"
          disabled={!state.canUndo}
          onClick={() => editor.undo()}
        >
          <Undo2 size={16} />
        </button>
        <button
          type="button"
          aria-label="Redo edit"
          title="Redo edit"
          disabled={!state.canRedo}
          onClick={() => editor.redo()}
        >
          <Redo2 size={16} />
        </button>
      </div>
      <div className="shade-row shade-actions">
        {mode ? (
          <>
            <button onClick={() => editor.cancel()}>
              <X size={15} />
              Cancel placement
            </button>
            {mode !== 'drag' && (
              <button className="primary" onClick={() => editor.atPin()}>
                At pin
              </button>
            )}
          </>
        ) : (
          <>
            <button
              className="primary"
              disabled={canopies.length >= limit}
              onClick={() => editor.begin('add')}
            >
              <Plus size={16} />
              Add canopy
            </button>
            {selected ? (
              <>
                <button onClick={() => editor.begin('move')}>
                  <Move size={15} />
                  Move
                </button>
                <button
                  disabled={!selected}
                  aria-label="Delete canopy"
                  title="Delete selected canopy"
                  onClick={() => editor.remove()}
                >
                  <Trash2 size={16} />
                </button>
              </>
            ) : (
              <button
                disabled={canopies.length >= limit}
                aria-label="Place canopy at pin"
                onClick={() => editor.atPin()}
              >
                <Crosshair size={15} /> At pin
              </button>
            )}
          </>
        )}
      </div>
      <div className="shade-row shade-gain">
        <span>
          New ground shade <small>within 35 m</small>
        </span>
        <strong>+{state.addedArea.toFixed(1)} m²</strong>
      </div>
      <PinResults editor={editor} state={state} />
      <div className="shade-row shade-layout">
        <select
          aria-label="Example layout"
          value={state.layout ?? (matches ? 'saved' : 'custom')}
          onChange={(event) => {
            if (event.target.value === 'saved') editor.loadSaved(saved);
            else editor.load(event.target.value as Layout);
          }}
        >
          <option value="custom" disabled>
            Custom layout
          </option>
          <option value="centred">Centred pair</option>
          <option value="staggered">Staggered pair</option>
          <option value="wide">Wider pair</option>
          <option value="empty">Clear all roofs</option>
          {saved && <option value="saved">Saved layout</option>}
        </select>
        <span>
          {canopies.length} {canopies.length === 1 ? 'roof' : 'roofs'} ·{' '}
          {Number(area.toFixed(2))} m²
        </span>
      </div>
      {selected ? (
        <fieldset className="shade-dimensions" disabled={!!mode}>
          <div className="shade-row">
            <label htmlFor="active-canopy">Selected roof</label>
            <select
              id="active-canopy"
              value={selected.id}
              onChange={(event) => editor.select(Number(event.target.value))}
            >
              {canopies.map((c) => (
                <option key={c.id} value={c.id}>
                  Canopy {c.id}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => editor.findSelected()}
              title="Centre on this roof"
              aria-label="Find selected canopy"
            >
              <Crosshair size={15} />
            </button>
          </div>
          {(Object.keys(fields) as Adjustment[]).map((field) => (
            <label className="shade-size" key={field}>
              {fields[field]}
              <input
                aria-label={fields[field]}
                type="range"
                {...adjustments[field]}
                value={selected[field]}
                onPointerDown={() => editor.startAdjustment()}
                onPointerUp={() => editor.finishAdjustment()}
                onPointerCancel={() => editor.finishAdjustment()}
                onBlur={() => editor.finishAdjustment()}
                onChange={(event) =>
                  editor.adjust(field, event.target.valueAsNumber)
                }
              />
              <span>
                {selected[field]}
                {field === 'angle' ? '°' : ' m'}
              </span>
            </label>
          ))}
        </fieldset>
      ) : (
        <>
          <p className="shade-help">
            {canopies.length === limit
              ? 'All eight roofs are in use. Select a roof to move or remove it.'
              : 'Tap Add canopy to place a 6 × 3 m roof, or use At pin to centre it on this spot.'}
          </p>
          {canopies.length > 0 && (
            <select
              aria-label="Find a canopy"
              value=""
              onChange={(event) => editor.select(Number(event.target.value))}
            >
              <option value="" disabled>
                Find a canopy elsewhere
              </option>
              {canopies.map((c) => (
                <option key={c.id} value={c.id}>
                  Canopy {c.id} ·{' '}
                  {Math.round(Math.hypot(c.u - state.pin.u, c.v - state.pin.v))}{' '}
                  m away
                </option>
              ))}
            </select>
          )}
        </>
      )}
      {state.atSquare && <Results editor={editor} state={state} />}
      {(saved || canopies.length > 0) && (
        <div className="shade-save">
          <button disabled={!!mode || !savedId || !!matches} onClick={save}>
            <Save size={14} />
            {matches
              ? 'Saved on this device'
              : saved
                ? 'Replace saved layout'
                : 'Save layout'}
          </button>
          {storageError && (
            <p role="alert">This browser could not save the layout.</p>
          )}
        </div>
      )}
      <details className="shade-info">
        <summary>How the shade study works</summary>
        <p>
          Pick a location or open City map and tap anywhere on land. Tap closer
          to move the red pin. On the wide map a tap can snap to nearby open
          ground. At street scale, tap Shade only to see under roofs and tree
          crowns.
        </p>
        <p>
          Drag a roof or choose Move and tap its new centre. Faded tree crowns
          still cast shade while you place a roof. Gold corners show the
          selection. Place up to {limit} roofs across the city. A layout
          replaces all roofs. Undo restores them. Save one design on this device
          before switching off.
        </p>
        <p>
          Focus the model and press Enter to inspect the centre or place a roof.
          Shift + arrows move a roof by 25 cm. Esc cancels and Delete removes
          it.
        </p>
        <p>
          The pin and bench points measure direct shade at 1.2 m. Tap the
          coordinates to enter a location. Scrub the pin timeline from 09:30 to
          19:30 CEST. Blue marks buildings, green trees, teal new shade and gold
          sun. At Universitat the strips mark shaded lengths on three estimated
          bench runs. Elsewhere each small dot is one recorded bench location.
        </p>
        <p>
          New ground shade estimates the area added by roofs within 35 m of the
          pin right now, sampled every 25 cm. Overlapping shadows count once.
          This flat model uses approximate building heights and opaque tree
          crowns. It omits weather, terrain, construction constraints and
          shadows cast from outside the model.
        </p>
        <p>
          Buildings ©{' '}
          <a
            href="https://www.openstreetmap.org/copyright"
            target="_blank"
            rel="noreferrer"
          >
            OpenStreetMap contributors
          </a>{' '}
          via{' '}
          <a href="https://openmaptiles.org/" target="_blank" rel="noreferrer">
            © OpenMapTiles
          </a>{' '}
          and OpenFreeMap. Benches and trees from{' '}
          <a
            href="https://opendata-ajuntament.barcelona.cat/data/dataset/infraestructures-inventari-bancs"
            target="_blank"
            rel="noreferrer"
          >
            Open Data BCN
          </a>{' '}
          (
          <a
            href="https://opendata-ajuntament.barcelona.cat/data/dataset/arbrat-viari"
            target="_blank"
            rel="noreferrer"
          >
            streets
          </a>
          ,{' '}
          <a
            href="https://opendata-ajuntament.barcelona.cat/data/dataset/arbrat-zona"
            target="_blank"
            rel="noreferrer"
          >
            zones
          </a>
          ,{' '}
          <a
            href="https://opendata-ajuntament.barcelona.cat/data/dataset/arbrat-parcs"
            target="_blank"
            rel="noreferrer"
          >
            parks
          </a>
          ). Crown sizes estimated from{' '}
          <a
            href="https://www.icgc.cat/ca/Geoinformacio-i-mapes/Dades-i-productes/Elevacions/Elevacions-territorial/Models-dalcaries"
            target="_blank"
            rel="noreferrer"
          >
            ICGC vegetation heights
          </a>{' '}
          and inventory medians (
          <a
            href="https://creativecommons.org/licenses/by/4.0/"
            target="_blank"
            rel="noreferrer"
          >
            CC BY 4.0
          </a>
          ). Includes illustrative model trees.
        </p>
      </details>
    </>
  );
}

function Tools({
  editor,
  slot,
  focus,
}: Omit<Props, 'controls'> & { editor: ShadeEditor }) {
  const state = useSyncExternalStore(
    editor.subscribe,
    editor.getSnapshot,
    editor.getSnapshot,
  );
  const { selected, mode, warning, overview, camera } = state;
  const panel = useRef<HTMLElement>(null);
  const view = state.trial ? 'preview' : state.map ? 'map' : 'editor';
  const previousView = useRef(view);
  useLayoutEffect(() => {
    if (!panel.current || previousView.current === view) return;
    previousView.current = view;
    // On small screens the list scrolls independently of the preview button.
    // Keep the new view's back and confirmation controls within reach.
    panel.current.parentElement?.scrollTo({ top: 0 });
    if (document.activeElement === document.body)
      panel.current
        .querySelector<HTMLButtonElement>('button:not(:disabled)')
        ?.focus({ preventScroll: true });
  }, [view]);
  // When 3D starts in a preview, place the camera at the site immediately.
  // Subsequent viewpoint changes still use the usual camera flight.
  const initialPreview = useRef(view === 'preview');
  useLayoutEffect(() => {
    if (slot !== 'panel') return;
    focus(
      camera.point,
      camera.heading,
      camera.pitch,
      camera.range,
      !initialPreview.current,
    );
    initialPreview.current = false;
  }, [slot, focus, camera]);
  if (slot === 'panel')
    return (
      <section
        ref={panel}
        className="shade-panel"
        aria-label="Shade simulator controls"
        onKeyDownCapture={(event) => {
          if (event.key === 'Escape') editor.cancel();
        }}
      >
        {state.trial ? (
          <>
            <TrialTools editor={editor} state={state} site={state.trial} />
            {!state.heatPeriod && (
              <>
                <PinResults editor={editor} state={state} />
                <div className="shade-row shade-gain">
                  <span>
                    New ground shade <small>within 35 m</small>
                  </span>
                  <strong>+{state.addedArea.toFixed(1)} m²</strong>
                </div>
              </>
            )}
            <p className="shade-help">
              Preview only · 6 × 3 m at 4 m height.{' '}
              {state.trial.plot && 'Gold marks the play area boundary. '}Adding
              the roof keeps your other canopies. You can move, resize or undo
              it.
            </p>
          </>
        ) : (
          <>
            <fieldset className="need-mode" aria-label="Shade study view">
              <button
                aria-pressed={!state.map}
                onClick={() => state.map && editor.closeHeatmap()}
              >
                <Layers size={15} />
                3D editor
              </button>
              <button
                aria-pressed={!!state.map}
                onClick={() => {
                  if (!state.map) void editor.openHeatmap();
                }}
              >
                <i />
                Heatmap
              </button>
            </fieldset>
            {state.map ? (
              <ShadeMap editor={editor} state={state} slot="panel" />
            ) : (
              <DesignTools editor={editor} state={state} />
            )}
          </>
        )}
      </section>
    );
  if (state.map && !state.trial)
    return <ShadeMap editor={editor} state={state} slot="stage" />;
  return (
    <>
      <nav className="view-presets shade-views" aria-label="Shade viewpoints">
        {state.trial && (
          <button
            className="button trial-hours"
            aria-pressed={!!state.heatPeriod}
            onClick={() => editor.toggleHours()}
          >
            <i />
            Sun hours
          </button>
        )}
        {!state.trial && (
          <button
            className="button"
            aria-pressed={overview}
            onClick={() => editor.view('city')}
          >
            <MapIcon size={15} /> City map
          </button>
        )}
        <button className="button" onClick={() => editor.view('top')}>
          <Grid2X2 size={15} /> Top view
        </button>
        <button className="button" onClick={() => editor.view('street')}>
          <Focus size={15} /> 3D view
        </button>
        <button
          className="button shade-close"
          disabled={!selected && !state.trial}
          onClick={() => editor.view('close')}
        >
          <Crosshair size={15} /> Close-up
        </button>
        <button
          className="button"
          aria-pressed={state.shadeOnly}
          onClick={() => editor.toggleRoofs()}
        >
          <Layers2 size={15} /> Shade only
        </button>
      </nav>
      {!overview && !state.heatPeriod && (
        <div className="shade-legend" aria-label="Ground shadows">
          <span>
            <i />
            Buildings
          </span>
          <span>
            <i />
            Trees
          </span>
          <span>
            <i />
            New shade
          </span>
          {state.trial?.plot && (
            <span>
              <i />
              Play area
            </span>
          )}
        </div>
      )}
      <output
        className={
          'shade-hint' +
          (warning ? ' warning' : '') +
          (overview ? ' map-hint' : '')
        }
      >
        {state.trial
          ? state.withTrial
            ? 'Preview · suggested canopy'
            : 'Before · current layout'
          : warning ||
            (!overview && state.note) ||
            (mode === 'drag'
              ? 'Release to move · Esc to cancel'
              : mode
                ? 'Tap open ground to place the roof · Esc to cancel'
                : overview
                  ? 'Tap the city to zoom in and inspect shade'
                  : state.shadeOnly
                    ? 'Tap a spot to measure shade · Drag to pan'
                    : selected
                      ? 'Tap ground to check shade · Drag a roof to move it'
                      : 'Tap ground to check shade · Drag to pan')}
      </output>
      {state.heatPeriod ? (
        <HoursBar editor={editor} period={state.heatPeriod} />
      ) : (
        !overview && <TimeBar editor={editor} state={state} />
      )}
    </>
  );
}

export default function ShadeTools({ controls, ...props }: Props) {
  if (!(controls instanceof ShadeEditor)) return null;
  return <Tools editor={controls} {...props} />;
}
