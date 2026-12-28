import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent,
} from 'react';
import { ArrowUpRight, LocateFixed, Minus, Plus, Scan } from 'lucide-react';
import type { ShadeEditor } from '@/features/shade-simulator';
import {
  cellCenter,
  pixel,
  sunMinutes,
} from '@/features/shade-simulator/exposure';
import type { Search } from '@/features/shade-simulator/planner';
import {
  averageRate,
  type MapLayer,
} from '@/features/shade-simulator/footfall';
import { searchRadius } from '@/features/shade-simulator/priorities';
import { atLocation, type Canopy } from '@/features/shade-simulator/simulation';
import { duration, extra, multiplier } from './shade-format';
import { paintHeatmap } from './shade-map-drawing';

type XY = { x: number; y: number };
type Camera = XY & { scale: number };
type Props = {
  editor: ShadeEditor;
  search: Search;
  roofs: readonly Canopy[];
  layer: MapLayer;
};

// Orientation labels only. The heatmap uses model coordinates, not districts.
const places: [string, number, number][] = [
  ['Eixample', 2.1645, 41.3925],
  ['Gràcia', 2.157, 41.404],
  ['Sagrada Família', 2.1744, 41.4036],
  ['El Clot', 2.188, 41.41],
  ['El Poblenou', 2.202, 41.402],
  ['Barri Gòtic', 2.1767, 41.3819],
  ['Montjuïc', 2.1551, 41.3705],
  ['Port Vell', 2.184, 41.376],
  ['Ciutadella', 2.188, 41.388],
  ['Port Olímpic', 2.2, 41.385],
];

function relative(
  event: { clientX: number; clientY: number },
  element: HTMLElement,
) {
  const box = element.getBoundingClientRect();
  return { x: event.clientX - box.left, y: event.clientY - box.top };
}
function pointers(points: Map<number, XY>) {
  const [a, b] = points.values();
  if (!b) return { ...a, span: 0 };
  return {
    x: (a.x + b.x) / 2,
    y: (a.y + b.y) / 2,
    span: Math.hypot(a.x - b.x, a.y - b.y),
  };
}

// Keep marker targets apart on narrow screens. A leader line still lands
// on the exact proposal, even when two streets share the same few pixels.
function layoutMarkers(points: XY[], w: number, h: number, local: boolean) {
  const compact = w <= 550;
  const gap = compact ? 36 : 43;
  const positions: XY[] = [];
  return points.map((p) => {
    if (p.x < 0 || p.y < 0 || p.x > w || p.y > h) return;
    function clear(x: number, y: number) {
      if (x < 20 || y < 20 || x > w - 20 || y > h - 20) return false;
      if (local && x < (compact ? 170 : 190) && y < (compact ? 62 : 78))
        return false;
      if (x > w - (compact ? 58 : 82) && y > h - 150) return false;
      if (h > 220 && Math.abs(x - w / 2) < 126 && y > h - 59) return false;
      if (!compact && x < 144 && y > h - 63) return false;
      return positions.every(
        (q) => (q.x - x) ** 2 + (q.y - y) ** 2 >= gap ** 2,
      );
    }
    let node = p;
    if (!clear(p.x, p.y)) {
      outer: for (let d = 22; d <= 155; d += 6) {
        for (let i = 0; i < 24; i++) {
          const x = p.x + d * Math.cos((i * Math.PI) / 12),
            y = p.y + d * Math.sin((i * Math.PI) / 12);
          if (clear(x, y)) {
            node = { x, y };
            break outer;
          }
        }
      }
    }
    positions.push(node);
    return node;
  });
}

export function HeatMapViewport({ editor, search, roofs, layer }: Props) {
  const { grid, period, near, suggestions, selected, flow } = search;
  const canvas = useRef<HTMLCanvasElement>(null);
  const surface = useRef<HTMLButtonElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [camera, setCamera] = useState<Camera>();
  const [notice, setNotice] = useState('');
  const [hover, setHover] = useState<XY>();
  const pressed = useRef(new Map<number, XY>());
  const tap = useRef<XY | undefined>(undefined);
  const { w, h } = size;
  const fit = Math.max(
    0.001,
    Math.min((w - 44) / grid.width, (h - 40) / grid.height),
  );
  const radius = searchRadius / grid.step;
  const base = near
    ? {
        ...pixel(grid, near),
        scale: Math.max(fit, Math.min(w - 46, h - 44) / (2 * radius)),
      }
    : { x: grid.width / 2, y: grid.height / 2, scale: fit };
  const frame = camera ?? base;
  const scale = frame.scale;
  const project = (p: XY) => ({
    x: w / 2 + (p.x - frame.x) * scale,
    y: h / 2 + (p.y - frame.y) * scale,
  });
  const inverse = (p: XY) => ({
    x: frame.x + (p.x - w / 2) / scale,
    y: frame.y + (p.y - h / 2) / scale,
  });
  const origin = project({ x: 0, y: 0 });
  const center = near && project(pixel(grid, near));
  const detailed = scale >= 0.9;
  const mark = suggestions[selected];
  const playAreas = useMemo(() => {
    if (search.goal !== 'playgrounds') return;
    return search.plots.map((plot, i) => (
      <path
        key={i}
        vectorEffect="non-scaling-stroke"
        d={plot.polygon
          .map(
            (ring) =>
              'M' +
              ring
                .map(
                  ([x, y]) =>
                    ((x - grid.west) / grid.step).toFixed(2) +
                    ',' +
                    ((grid.north - y) / grid.step).toFixed(2),
                )
                .join('L') +
              'Z',
          )
          .join('')}
        fill="none"
        stroke={mark?.plot === plot ? '#fdf1ae' : '#fff'}
        strokeWidth={mark?.plot === plot ? 2.5 : detailed ? 1.5 : 1}
      />
    ));
  }, [search.goal, search.plots, grid, mark?.plot, detailed]);
  const target = mark && project(pixel(grid, mark.roof));
  const visible = (p: XY, pad = 12) =>
    p.x > pad && p.y > pad && p.x < w - pad && p.y < h - pad;
  const locate = (p: XY) => {
    const q = inverse(p);
    const x = Math.floor(q.x),
      y = Math.floor(q.y);
    if (x < 0 || y < 0 || x >= grid.width || y >= grid.height) return;
    return {
      cell: grid.cells[y * grid.width + x],
      flow: flow?.[y * grid.width + x],
      point: cellCenter(grid, x, y),
    };
  };
  const cursor = hover && locate(hover);
  const cell = cursor?.cell;
  const reading = cell === undefined ? undefined : sunMinutes(cell, period);

  // Keep the canvas and keyboard focus when a search moves. Redraw only
  // when the time, the underlying grid or the level of detail changes.
  const [lastArea, setLastArea] = useState(near);
  if (lastArea !== near) {
    setLastArea(near);
    setCamera(undefined);
    setHover(undefined);
    setNotice('');
  }
  useLayoutEffect(() => {
    const node = surface.current!;
    const observer = new ResizeObserver(([entry]) => {
      setSize({ w: entry.contentRect.width, h: entry.contentRect.height });
      setCamera(undefined);
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  const measured = w > 0 && h > 0;
  useEffect(() => {
    if (measured)
      paintHeatmap(canvas.current!, grid, period, detailed, layer, flow);
  }, [grid, period, detailed, measured, layer, flow]);

  function changeView(at: XY, after: XY, factor: number) {
    setCamera((current) => {
      const view = current ?? base;
      const next = Math.max(fit, Math.min(18, view.scale * factor));
      if (next <= fit)
        return undefined === near
          ? undefined
          : { x: grid.width / 2, y: grid.height / 2, scale: fit };
      return {
        scale: next,
        x: Math.min(
          grid.width,
          Math.max(
            0,
            view.x + (at.x - w / 2) / view.scale - (after.x - w / 2) / next,
          ),
        ),
        y: Math.min(
          grid.height,
          Math.max(
            0,
            view.y + (at.y - h / 2) / view.scale - (after.y - h / 2) / next,
          ),
        ),
      };
    });
  }
  useEffect(() => {
    const element = surface.current!;
    const wheel = (event: WheelEvent) => {
      event.preventDefault();
      const p = relative(event, element);
      changeView(
        p,
        p,
        Math.exp(Math.max(-0.55, Math.min(0.55, -event.deltaY * 0.0025))),
      );
    };
    element.addEventListener('wheel', wheel, { passive: false });
    return () => element.removeEventListener('wheel', wheel);
  });

  function searchAt(p: XY) {
    const picked = locate(p);
    if (!picked || picked.cell === 1) {
      setNotice('Choose a location on land inside the model.');
      return;
    }
    editor.planner.search(period, picked.point);
  }
  function down(event: PointerEvent<HTMLButtonElement>) {
    if (event.button !== 0) return;
    event.currentTarget.focus({ preventScroll: true });
    event.currentTarget.setPointerCapture(event.pointerId);
    const p = relative(event, event.currentTarget);
    pressed.current.set(event.pointerId, p);
    tap.current = pressed.current.size === 1 ? p : undefined;
    setHover(undefined);
    setNotice('');
  }
  function move(event: PointerEvent<HTMLButtonElement>) {
    const p = relative(event, event.currentTarget);
    const points = pressed.current;
    if (!points.has(event.pointerId)) {
      if (detailed && event.pointerType === 'mouse') setHover(p);
      return;
    }
    const a = pointers(points);
    if (tap.current && Math.hypot(tap.current.x - p.x, tap.current.y - p.y) < 5)
      return;
    tap.current = undefined;
    points.set(event.pointerId, p);
    const b = pointers(points);
    changeView(a, b, a.span > 1 && b.span > 1 ? b.span / a.span : 1);
  }
  function up(event: PointerEvent<HTMLButtonElement>) {
    const p = tap.current;
    tap.current = undefined;
    if (
      pressed.current.delete(event.pointerId) &&
      p &&
      event.type === 'pointerup'
    )
      searchAt(p);
  }
  function zoom(multiplier: number) {
    const p = { x: w / 2, y: h / 2 };
    changeView(p, p, multiplier);
  }
  const length =
    [1000, 500, 200, 100, 50, 20, 10, 5].find(
      (n) => (n * scale) / grid.step < Math.min(110, w * 0.22),
    ) ?? 5;
  const markers = suggestions.map((s) => project(pixel(grid, s.roof)));
  const nodes = layoutMarkers(markers, w, h, !!near);
  const compact = w <= 520 || h <= 320;
  return (
    <div className="need-viewport">
      <button
        className="need-surface"
        ref={surface}
        type="button"
        aria-label="Interactive sunlight map. Tap to search nearby, plus or minus to zoom, arrows to pan, Enter to search the centre, Home to reset."
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
        onLostPointerCapture={up}
        onPointerLeave={() => setHover(undefined)}
        onClick={(event) => {
          if (event.detail === 0) searchAt({ x: w / 2, y: h / 2 });
        }}
        onKeyDown={(event) => {
          const p = { x: w / 2, y: h / 2 };
          switch (event.key) {
            case '+':
            case '=':
              zoom(1.6);
              break;
            case '-':
              zoom(1 / 1.6);
              break;
            case 'Home':
              setCamera(undefined);
              break;
            case 'ArrowUp':
              changeView(p, { ...p, y: p.y + 80 }, 1);
              break;
            case 'ArrowDown':
              changeView(p, { ...p, y: p.y - 80 }, 1);
              break;
            case 'ArrowLeft':
              changeView(p, { ...p, x: p.x + 80 }, 1);
              break;
            case 'ArrowRight':
              changeView(p, { ...p, x: p.x - 80 }, 1);
              break;
            default:
              return;
          }
          event.preventDefault();
        }}
      >
        <canvas
          width={grid.width}
          height={grid.height}
          ref={canvas}
          style={{
            transform:
              'translate(' +
              origin.x +
              'px,' +
              origin.y +
              'px) scale(' +
              scale +
              ')',
            imageRendering: scale >= 4 ? 'pixelated' : 'auto',
          }}
        />
        {playAreas && (
          <svg
            className="need-play"
            width="100%"
            height="100%"
            aria-hidden="true"
          >
            <g
              transform={
                'translate(' +
                origin.x +
                ' ' +
                origin.y +
                ') scale(' +
                scale +
                ')'
              }
            >
              {playAreas}
            </g>
          </svg>
        )}
        {w > 0 &&
          places.map(([name, lon, lat]) => {
            if (compact && !['Eixample', 'El Clot', 'Port Vell'].includes(name))
              return null;
            const p = project(pixel(grid, atLocation(lon, lat)));
            if (
              !visible(p, 24) ||
              Math.min(p.x, w - p.x) < name.length * 4 + 8 ||
              (near && p.x < 208 && p.y < 78) ||
              nodes.some(
                (q) =>
                  q &&
                  Math.abs(p.x - q.x) < (compact ? 50 : 80) &&
                  Math.abs(p.y - q.y) < (compact ? 24 : 37),
              )
            )
              return null;
            return (
              <span
                key={name}
                className="need-place"
                style={{ left: p.x, top: p.y }}
              >
                {name}
              </span>
            );
          })}
        {center && (
          <span
            className="need-radius"
            style={{
              left: center.x,
              top: center.y,
              width: 2 * radius * scale,
              height: 2 * radius * scale,
            }}
          />
        )}
        {roofs.map((r) => {
          const p = project(pixel(grid, r));
          if (!visible(p, 0)) return null;
          return (
            <i
              key={r.id}
              className="need-roof"
              style={{ left: p.x, top: p.y }}
            />
          );
        })}
        {reading !== undefined && hover && detailed && (
          <span
            className="need-reading"
            style={{
              left: Math.max(2, Math.min(w - (flow ? 225 : 145), hover.x + 14)),
              top: Math.max(4, hover.y - 41),
            }}
          >
            {duration(reading)} sun
            {flow &&
              (cursor?.flow
                ? ' · ' + multiplier(cursor.flow / averageRate) + ' traffic'
                : ' · No traffic data')}
          </span>
        )}
      </button>
      <svg
        className="need-leaders"
        width="100%"
        height="100%"
        aria-hidden="true"
      >
        {detailed && mark?.walk && (
          <polyline
            points={mark.walk.path
              .map((p) => {
                const q = project(pixel(grid, p));
                return q.x + ',' + q.y;
              })
              .join(' ')}
            stroke="#fff9cd"
            strokeWidth="3"
            strokeLinecap="round"
            fill="none"
          />
        )}
        {nodes.map((p, i) => {
          const a = markers[i];
          return (
            p &&
            p !== a && (
              <g key={i}>
                <path
                  d={'M ' + a.x + ' ' + a.y + ' L ' + p.x + ' ' + p.y}
                  stroke="#0c2131"
                  strokeWidth="4"
                />
                <path
                  d={'M ' + a.x + ' ' + a.y + ' L ' + p.x + ' ' + p.y}
                  stroke="#fff"
                  strokeWidth="1.5"
                />
                <circle
                  cx={a.x}
                  cy={a.y}
                  r="3"
                  fill="#fff"
                  stroke="#0c2131"
                  strokeWidth="1"
                />
              </g>
            )
          );
        })}
      </svg>
      {nodes.map((p, i) => {
        if (!p) return null;
        const site = suggestions[i];
        return (
          <button
            key={i}
            style={{ left: p.x, top: p.y }}
            className="need-marker"
            aria-pressed={i === selected}
            title={site.street + ' · +' + extra(site, period)}
            aria-label={'Site ' + (i + 1) + ' · ' + site.street}
            onClick={() => editor.planner.choose(i)}
          >
            {i + 1}
          </button>
        );
      })}
      <nav className="need-zoom" aria-label="Heatmap zoom">
        <button aria-label="Zoom heatmap in" onClick={() => zoom(1.65)}>
          <Plus size={18} />
        </button>
        <button
          aria-label="Zoom heatmap out"
          disabled={scale <= fit}
          onClick={() => zoom(1 / 1.65)}
        >
          <Minus size={18} />
        </button>
        <button
          aria-label="Fit search area"
          title="Fit search area"
          onClick={() => setCamera(undefined)}
        >
          <Scan size={16} />
        </button>
      </nav>
      {near && (
        <div className="need-near">
          <button onClick={() => editor.planner.search(period)}>
            Citywide
          </button>
          <button
            onClick={() => {
              if (!editor.studyArea(near))
                setNotice('No open ground nearby. Tap closer to a street.');
            }}
          >
            Study here <ArrowUpRight size={13} />
          </button>
        </div>
      )}
      <span
        className="need-distance"
        style={{ width: (length * scale) / grid.step }}
      >
        {length} m
      </span>
      {target && !visible(target) ? (
        <button
          className="need-hint locate"
          onClick={() => setCamera(undefined)}
        >
          <LocateFixed size={14} /> Show suggestions
        </button>
      ) : (
        <output className={'need-hint' + (notice ? ' warning' : '')}>
          {notice ||
            (near
              ? searchRadius + ' m radius · Tap to search elsewhere'
              : 'Tap the map to find nearby sites')}
        </output>
      )}
    </div>
  );
}
