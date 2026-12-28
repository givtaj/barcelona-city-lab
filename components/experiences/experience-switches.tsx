import type {
  ExperienceDefinition,
  ExperienceState,
} from '@/lib/experiences/types';

type Props = {
  definitions: readonly ExperienceDefinition[];
  states: readonly ExperienceState[];
  ready: boolean;
  onToggle: (id: string, enabled: boolean) => void;
};

export function ExperienceSwitches({
  definitions,
  states,
  ready,
  onToggle,
}: Props) {
  if (!definitions.length) return null;
  return (
    <section className="experiences" aria-label="Optional experiences">
      <div className="section-label">EXPERIENCES</div>
      {definitions.map((definition) => {
        const state = states.find(({ id }) => id === definition.id);
        const enabled = state?.status === 'on' || state?.status === 'loading';
        return (
          <div className="experience" key={definition.id}>
            <button
              type="button"
              role="switch"
              aria-checked={enabled}
              aria-label={definition.title}
              disabled={!ready && !enabled}
              onClick={() => onToggle(definition.id, !enabled)}
            >
              <span>{definition.title}</span>
              <span className="experience-toggle" aria-hidden="true">
                <span />
              </span>
            </button>
            <p>{definition.description}</p>
            <output
              className={
                state?.status === 'error' || state?.status === 'loading'
                  ? 'experience-status'
                  : 'experience-status compact'
              }
            >
              {state?.status === 'loading'
                ? 'Starting…'
                : state?.status === 'on'
                  ? 'On'
                  : state?.status === 'error'
                    ? state.message
                    : 'Off'}
            </output>
          </div>
        );
      })}
    </section>
  );
}
