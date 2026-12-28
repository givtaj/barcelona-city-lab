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

const loadShadeTools = () => import('./shade-tools');
const ShadeTools = lazy(loadShadeTools);
// Keep the panel inside the same failure and cancellation boundary as the
// simulation. Neither chunk is requested until the switch is turned on.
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
  const [status, setStatus] = useState<ModelStatus>({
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
    let experienceManager: ExperienceManager | undefined;
    // Cesium workers resolve URLs from their own scripts. Give them the
    // absolute asset folder before importing Cesium, including any site prefix.
    (window as Window & { CESIUM_BASE_URL?: string }).CESIUM_BASE_URL = new URL(
      './cesium/',
      document.baseURI,
    ).href;
    import('@/lib/city/scene')
      .then(({ CityScene }) => {
        if (cancelled || !container.current) return;
        try {
          scene = new CityScene(container.current, (next) => {
            if (!cancelled) {
              setStatus(next);
              if (next.state === 'error') {
                experienceManager?.dispose();
                setExperienceStates(experienceManager?.states ?? []);
              }
            }
          });
          engine.current = scene;
          experienceManager = new ExperienceManager(
            available,
            scene.experienceServices,
            (states) => {
              if (cancelled) return;
              if (initialStudy.current) {
                const editor = states.find((s) => s.id === 'shade-simulator')
                  ?.controls as ShadeEditor | undefined;
                if (editor) {
                  editor.openAt(initialStudy.current);
                  initialStudy.current = undefined;
                }
              }
              setExperienceStates(states);
            },
          );
          manager.current = experienceManager;
          setExperienceStates(experienceManager.states);
        } catch {
          experienceManager?.dispose();
          scene?.destroy();
          setStatus({
            state: 'error',
            message:
              'The 3D renderer could not start. Check browser hardware acceleration.',
          });
        }
      })
      .catch(() => {
        if (!cancelled)
          setStatus({
            state: 'error',
            message: 'The model viewer could not load.',
          });
      });
    return () => {
      cancelled = true;
      experienceManager?.dispose();
      scene?.destroy();
      if (engine.current === scene) engine.current = null;
      if (manager.current === experienceManager) manager.current = null;
    };
  }, [loadKey]);
  const ready = status.state === 'ready';
  const shade = experienceStates.find(({ id }) => id === 'shade-simulator')
    ?.controls as ShadeEditor | undefined;
  const studying = view === 'study';
  const focusStudy = useCallback(
    (target: ModelPoint, heading: number, pitch: number, range: number) => {
      setView('study');
      engine.current?.flyToModel(target, heading, pitch, range);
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
          {ready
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
            ready={ready}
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
          {shade != null && (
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
            {ready
              ? status.message
              : 'A Blender environment built on Barcelona’s mapped geography.'}
          </p>
        </aside>
        <section className="model-stage" aria-label="Barcelona 3D model">
          <div ref={container} className="cesium-host" />
          {!ready && (
            <div className="model-message" aria-live="polite">
              {status.state === 'loading' ? (
                <LoaderCircle className="spin" size={30} />
              ) : (
                <Box size={36} />
              )}
              <h1>
                {status.state === 'missing'
                  ? 'Model export unavailable'
                  : status.state === 'error'
                    ? 'Viewer unavailable'
                    : 'Opening Barcelona'}
              </h1>
              <p>{status.message}</p>
              {status.state !== 'loading' && (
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
