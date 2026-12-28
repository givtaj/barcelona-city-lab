'use client';
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';
import {
  Anchor,
  ArrowUpRight,
  Box,
  Compass,
  Eye,
  Focus,
  LoaderCircle,
  MapPin,
  Minus,
  Plus,
  Waves,
} from 'lucide-react';
import {
  neighborhoods,
  waterfront,
  overview,
  type Neighborhood,
} from '@/lib/city/neighborhoods';
import type { CityScene, ModelStatus, WaterfrontView } from '@/lib/city/scene';
import { ExperienceManager } from '@/lib/experiences/manager';
import type { ExperienceState, ModelPoint } from '@/lib/experiences/types';
import { experiences } from '@/features/registry';
import type { ShadeEditor } from '@/features/shade-simulator';
import { ExperienceSwitches } from '@/components/experiences/experience-switches';
import { linkedView, openLinkedHeatmap } from './heatmap-entry';

const loadShadeTools = () => import('./shade-tools');
const ShadeTools = lazy(loadShadeTools);
// Keep the panel inside the same failure and cancellation boundary as the
// simulation. Both chunks load only when the experience is requested.
const available = experiences.map((definition) =>
  definition.id === 'shade-simulator'
    ? {
        ...definition,
        async load(signal: AbortSignal) {
          const [module] = await Promise.all([
            definition.load(signal),
            loadShadeTools(),
          ]);
          return module;
        },
      }
    : definition,
);

export default function CityLab() {
  const container = useRef<HTMLDivElement>(null);
  const sidebar = useRef<HTMLElement>(null);
  const initialStudy = useRef<string | undefined>(undefined);
  const engine = useRef<CityScene | null>(null);
  const manager = useRef<ExperienceManager | null>(null);
  const [experienceStates, setExperienceStates] = useState<
    readonly ExperienceState[]
  >([]);
  const [status, setStatus] = useState<
    ModelStatus | { state: 'heatmap'; message: string }
  >({
    state: 'loading',
    message: 'Opening model viewer',
  });
  const [active, setActive] = useState(neighborhoods[3]);
  const [view, setView] = useState<
    WaterfrontView | 'place' | 'overview' | 'study'
  >('waterfront');
  const [loadKey, setLoadKey] = useState(0);
  useEffect(() => {
    let cancelled = false;
    let scene: CityScene | undefined;
    let stopWatching: (() => void) | undefined;
    let entry = available.some(({ id }) => id === 'shade-simulator')
      ? linkedView(window.location.search)
      : undefined;
    const experienceManager = new ExperienceManager(
      available,
      undefined,
      (states) => {
        if (cancelled) return;
        const shade = states.find((s) => s.id === 'shade-simulator');
        const editor = shade?.controls as ShadeEditor | undefined;
        if (entry) {
          if (shade?.status === 'loading')
            setStatus({
              state: 'loading',
              message:
                entry === 'passeig-de-gracia'
                  ? 'Opening the canopy preview on Passeig de Gràcia.'
                  : 'Opening the shade heatmap.',
            });
          else if (shade?.status === 'error')
            setStatus({
              state: 'error',
              message:
                'The shade data could not load. Check your connection and try again.',
            });
          else if (editor && !stopWatching)
            stopWatching = openLinkedHeatmap(
              editor,
              entry,
              () => setStatus({ state: 'heatmap', message: 'Shade heatmap' }),
              startCity,
            );
          else if (shade?.status === 'off') startCity();
        } else if (editor && initialStudy.current) {
          editor.openAt(initialStudy.current);
          initialStudy.current = undefined;
        }
        setExperienceStates(states);
      },
    );
    manager.current = experienceManager;

    function startCity() {
      entry = undefined;
      stopWatching?.();
      stopWatching = undefined;
      setStatus({ state: 'loading', message: 'Opening the 3D environment.' });
      void loadScene();
    }

    async function loadScene() {
      // Resolve workers against the project path before importing Cesium.
      (window as Window & { CESIUM_BASE_URL?: string }).CESIUM_BASE_URL =
        new URL('./cesium/', document.baseURI).href;
      try {
        const { CityScene } = await import('@/lib/city/scene');
        if (cancelled || !container.current) return;
        scene = new CityScene(container.current, (next) => {
          if (cancelled) return;
          if (next.state === 'ready' && scene)
            experienceManager.attachScene(scene.experienceServices);
          if (next.state === 'error' || next.state === 'missing') {
            experienceManager.dispose();
            setExperienceStates(experienceManager.states);
          }
          setStatus(next);
        });
        engine.current = scene;
      } catch {
        if (cancelled) return;
        experienceManager.dispose();
        setExperienceStates(experienceManager.states);
        scene?.destroy();
        setStatus({
          state: 'error',
          message:
            'The 3D viewer could not start. Check your connection and browser hardware acceleration.',
        });
      }
    }

    if (entry) void experienceManager.setEnabled('shade-simulator', true);
    else void loadScene();
    return () => {
      cancelled = true;
      stopWatching?.();
      experienceManager.dispose();
      scene?.destroy();
      if (engine.current === scene) engine.current = null;
      if (manager.current === experienceManager) manager.current = null;
    };
  }, [loadKey]);
  const shade = experienceStates.find(({ id }) => id === 'shade-simulator')
    ?.controls as ShadeEditor | undefined;
  const mapFirst = status.state === 'heatmap';
  const ready = status.state === 'ready' || (mapFirst && !!shade);
  const loading = status.state === 'loading' || mapFirst;
  const studying = mapFirst || view === 'study';
  const focusStudy = useCallback(
    (
      target: ModelPoint,
      heading: number,
      pitch: number,
      range: number,
      animate: boolean,
    ) => {
      if (!engine.current) return;
      setView('study');
      engine.current.flyToModel(target, heading, pitch, range, animate);
    },
    [],
  );
  function fly(n: Neighborhood) {
    setActive(n);
    if (shade) {
      shade.go(n.id);
      sidebar.current?.scrollTo({ top: 0 });
      return;
    }
    setView(n.id === 'overview' ? 'overview' : 'place');
    engine.current?.flyTo(n);
  }
  function showWaterfront(next: WaterfrontView) {
    setActive(neighborhoods[3]);
    setView(next);
    engine.current?.flyToPreset(next);
  }
  function reloadViewer() {
    setStatus({ state: 'loading', message: 'Opening the 3D environment.' });
    setActive(neighborhoods[3]);
    setView('waterfront');
    setLoadKey((value) => value + 1);
  }
  return (
    <main className="city-lab">
      <header className="topbar">
        <div className="brand">
          <Box />
          <strong>
            BARCELONA <span>CITY LAB</span>
          </strong>
        </div>
        <span className="model-status">
          {mapFirst
            ? 'SHADE HEATMAP'
            : ready
              ? 'EXPLORE IN 3D'
              : status.state === 'loading'
                ? 'LOADING ENVIRONMENT'
                : 'VIEWER UNAVAILABLE'}
        </span>
      </header>
      <div className="workspace">
        <aside ref={sidebar} className={shade ? 'sidebar editing' : 'sidebar'}>
          <ExperienceSwitches
            definitions={available}
            states={experienceStates}
            ready={status.state === 'ready'}
            onToggle={(id, enabled) => {
              if (id === 'shade-simulator') {
                initialStudy.current =
                  enabled && (view === 'place' || view === 'overview')
                    ? active.id
                    : undefined;
              }
              void manager.current?.setEnabled(id, enabled);
            }}
          />
          {ready && shade != null && (
            <Suspense fallback={<p>Opening shade tools…</p>}>
              <ShadeTools controls={shade} slot="panel" focus={focusStudy} />
            </Suspense>
          )}
          <div className="section-label">
            <MapPin size={16} />
            NEIGHBORHOODS
          </div>
          <nav className="neighborhoods" aria-label="Neighborhood views">
            {neighborhoods.map((n, i) => (
              <button
                key={n.id}
                disabled={!ready}
                onClick={() => fly(n)}
                aria-pressed={!studying && active.id === n.id}
                className={`neighborhood ${!studying && active.id === n.id ? 'active' : ''}`}
              >
                <span className="number">0{i + 1}</span>
                <span>
                  <strong>{n.name}</strong>
                  <small>{n.setting}</small>
                </span>
                <ArrowUpRight size={17} />
              </button>
            ))}
          </nav>
          <div className="section-label waterfront-title">
            <Waves size={16} />
            BOATS & BEACHES
          </div>
          <nav className="waterfront-grid" aria-label="Waterfront views">
            {waterfront.map((n, i) => (
              <button
                key={n.id}
                disabled={!ready}
                onClick={() => fly(n)}
                aria-pressed={!studying && active.id === n.id}
                className={!studying && active.id === n.id ? 'active' : ''}
              >
                {i < 2 ? <Anchor size={15} /> : <Waves size={15} />}
                <span>{n.shortName}</span>
              </button>
            ))}
          </nav>
          <p className="source-note">
            {mapFirst
              ? 'The map shows estimated direct sunlight on 15 July 2026.'
              : ready
                ? status.message
                : 'A Blender environment built on Barcelona’s mapped geography.'}
          </p>
        </aside>
        <section
          className="model-stage"
          aria-label={mapFirst ? 'Barcelona shade map' : 'Barcelona 3D model'}
        >
          <div ref={container} className="cesium-host" />
          {!ready && (
            <div className="model-message" aria-live="polite">
              {loading ? (
                <LoaderCircle className="spin" size={30} />
              ) : (
                <Box size={36} />
              )}
              <h1>
                {mapFirst
                  ? 'Opening shade heatmap'
                  : status.state === 'missing'
                    ? 'Model export unavailable'
                    : status.state === 'error'
                      ? 'Viewer unavailable'
                      : 'Opening Barcelona'}
              </h1>
              <p>{status.message}</p>
              {!loading && (
                <button className="button" onClick={reloadViewer}>
                  Reload viewer
                </button>
              )}
            </div>
          )}
          {ready && (
            <>
              {shade != null ? (
                <Suspense fallback={null}>
                  <ShadeTools
                    controls={shade}
                    slot="stage"
                    focus={focusStudy}
                  />
                </Suspense>
              ) : (
                <nav className="view-presets" aria-label="Scene viewpoints">
                  <button
                    className="button"
                    aria-pressed={view === 'waterfront'}
                    onClick={() => showWaterfront('waterfront')}
                  >
                    <Waves size={16} />
                    Waterfront
                  </button>
                  <button
                    className="button"
                    aria-pressed={view === 'close'}
                    onClick={() => showWaterfront('close')}
                  >
                    <Eye size={16} />
                    Close-up
                  </button>
                  <button
                    className="button"
                    aria-pressed={view === 'overview'}
                    onClick={() => fly(overview)}
                  >
                    <Focus size={16} />
                    City overview
                  </button>
                </nav>
              )}
              <div className="model-controls">
                <button
                  aria-label="Zoom in"
                  onClick={() => engine.current?.zoom(true)}
                >
                  <Plus size={20} />
                </button>
                <button
                  aria-label="Zoom out"
                  onClick={() => engine.current?.zoom(false)}
                >
                  <Minus size={20} />
                </button>
                <button
                  aria-label="Point north"
                  onClick={() => engine.current?.north()}
                >
                  <Compass size={20} />
                </button>
              </div>
              {!shade && (
                <div className="model-caption">
                  <span>
                    {studying
                      ? 'CITY VIEW'
                      : view === 'close'
                        ? 'WATERFRONT · CLOSE-UP'
                        : active.setting}
                  </span>
                  <h1>{studying ? 'Barcelona' : active.name}</h1>
                  <p>
                    Drag to pan · Scroll to zoom · Click map + arrow keys to
                    orbit
                  </p>
                </div>
              )}
            </>
          )}
        </section>
      </div>
    </main>
  );
}
