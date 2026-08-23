/**
 * The Model settings strip: collapsed, below the stage, and not part of either
 * panel.
 *
 * `UI_DESIGN.2026-08-23` section 5. What is in here is a property of the
 * MODELS. What is in the two panel shelves is what is on screen and where it is
 * looked at from. The strip is collapsed because a property you set once should
 * not spend a row of a screen that has none to spare, and it is below the stage
 * rather than inside a panel because half of it applies to both panels and none
 * of it belongs to either.
 *
 * See `src/viewer/modelSettings.ts` for what each group means and why the beam
 * dim's tuned pair can be exposed without unpinning the test that measures it.
 */
import type { ChestControl } from '../viewer/chestContext.ts';
import {
  LIGHTING_PRESETS,
  defaultModelSettings,
  type CutFace,
  type LightingPreset,
  type ModelSettings,
  type StructureTint,
} from '../viewer/modelSettings.ts';

export interface ModelSettingsProps {
  open: boolean;
  onToggle: () => void;
  settings: ModelSettings;
  onChange: (next: ModelSettings) => void;
  /** Put every one of them back to what the app ships. */
  onReset: () => void;
  /** No chest is bound to this pack, so its opacities have nothing to act on. */
  bodyAvailable: boolean;
  /** Explore has no beam, so the beam dim has nothing to dim. */
  beamAvailable: boolean;
}

/** A number with two buttons and a readout. The design's `step` idiom. */
function Step({ label, value, onStep, format, hint, testId, disabled = false }: {
  label: string;
  value: number;
  onStep: (direction: -1 | 1) => void;
  format: (value: number) => string;
  hint: string;
  testId: string;
  disabled?: boolean;
}) {
  return (
    <div className="settings__row" data-disabled={disabled ? 'yes' : 'no'}>
      <span className="settings__key" title={label}>{label}</span>
      <span className="step" data-testid={testId}>
        <button
          type="button"
          onClick={() => onStep(-1)}
          disabled={disabled}
          data-hint={hint}
          aria-label={`Less ${label}`}
          data-testid={`${testId}-down`}
        >
          −
        </button>
        <span className="step__value">{format(value)}</span>
        <button
          type="button"
          onClick={() => onStep(1)}
          disabled={disabled}
          data-hint={hint}
          aria-label={`More ${label}`}
          data-testid={`${testId}-up`}
        >
          +
        </button>
      </span>
    </div>
  );
}

/** One of a small set of named states. The design's `pick` idiom. */
function Pick<T extends string>({ label, value, options, onChoose, hint, testId, disabled = false }: {
  label: string;
  value: T;
  options: readonly { value: T; label: string; title: string }[];
  onChoose: (value: T) => void;
  hint: string;
  testId: string;
  disabled?: boolean;
}) {
  return (
    <div className="settings__row" data-disabled={disabled ? 'yes' : 'no'}>
      <span className="settings__key" title={label}>{label}</span>
      <span className="settings__pick" role="radiogroup" aria-label={label} data-testid={testId}>
        {options.map((option) => (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={option.value === value}
            disabled={disabled}
            className={option.value === value ? 'chip chip--small chip--on' : 'chip chip--small'}
            onClick={() => onChoose(option.value)}
            data-hint={hint}
            title={option.title}
            data-testid={`${testId}-${option.value}`}
          >
            {option.label}
          </button>
        ))}
      </span>
    </div>
  );
}

const TINTS: readonly { value: StructureTint; label: string; title: string }[] = [
  { value: 'full', label: 'full', title: 'The palette as authored: red is left heart, blue is right.' },
  { value: 'muted', label: 'muted', title: 'Hue kept, most of the chroma spent. Shape reads first.' },
  { value: 'off', label: 'off', title: 'One neutral for every structure. The colour makes no claim.' },
];

const CUT_FACES: readonly { value: CutFace; label: string; title: string }[] = [
  { value: 'tissue', label: 'tissue', title: 'The cut face takes the structure’s own colour.' },
  { value: 'blood', label: 'blood', title: 'The cut face takes the blood-pool colour, as a cavity reads on echo.' },
  { value: 'distinct', label: 'distinct', title: 'One colour for every cut face, so the section is unmistakably a section.' },
];

const PRESETS: readonly { value: LightingPreset; label: string; title: string }[] =
  (Object.keys(LIGHTING_PRESETS) as LightingPreset[]).map((value) => ({
    value,
    label: value,
    title: LIGHTING_PRESETS[value].label,
  }));

const BODY_ROWS: readonly { control: ChestControl; label: string }[] = [
  { control: 'skin', label: 'skin' },
  { control: 'skeleton', label: 'skeleton' },
  { control: 'lungs', label: 'lungs' },
];

const percent = (value: number) => `${Math.round(value * 100)}%`;
const twoPlaces = (value: number) => value.toFixed(2);

export default function ModelSettingsStrip({
  open, onToggle, settings, onChange, onReset, bodyAvailable, beamAvailable,
}: ModelSettingsProps) {
  const patch = (next: Partial<ModelSettings>) => onChange({ ...settings, ...next });
  /*
   * Whether anything has been moved, so `Default` says whether it would do
   * something. Compared by VALUE against a fresh set of defaults rather than
   * tracked by a flag: a flag is a second copy of the same fact and can be
   * wrong, and this comparison cannot.
   */
  const atDefaults = JSON.stringify(settings) === JSON.stringify(defaultModelSettings());

  return (
    <section className="strip" data-testid="model-settings" data-open={open ? 'yes' : 'no'}>
      <div className="strip__head">
        <button
          type="button"
          className="strip__toggle"
          onClick={onToggle}
          aria-expanded={open}
          data-hint="What the models are made of: colour, opacity, lighting, beam dim."
          title="Properties of the models themselves — not the camera, and not what is shown."
          data-testid="model-settings-toggle"
        >
          <span className="strip__caret" aria-hidden="true">{open ? '▾' : '▸'}</span>
          <span className="gut">More settings</span>
          {!open && <span className="val strip__summary">heart, body, lighting, beam</span>}
        </button>

        {/*
          * BACK TO WHAT THE APP SHIPS, beside the title rather than inside the
          * panel: every group has its own controls and none of them owns this
          * one. Disabled when nothing has moved, so it says whether it would do
          * anything before it is pressed.
          */}
        <button
          type="button"
          className="chip chip--small"
          onClick={onReset}
          disabled={atDefaults}
          data-hint="Put every one of these back to what the app ships."
          title={atDefaults
            ? 'Every setting here is already what the app ships.'
            : 'Put heart, body, lighting and beam dim back to what the app ships.'}
          data-testid="model-settings-default"
        >
          Default
        </button>
      </div>

      {open && (
        <div className="settings">
          <div className="settings__group">
            <div className="gut settings__title">Heart</div>
            <Step
              label="brightness"
              value={settings.heart.brightness}
              format={twoPlaces}
              hint="How bright every structure’s own colour is drawn."
              testId="heart-brightness"
              onStep={(direction) => patch({
                heart: {
                  ...settings.heart,
                  brightness: settings.heart.brightness + direction * 0.05,
                },
              })}
            />
            <Pick
              label="structure colour"
              value={settings.heart.tint}
              options={TINTS}
              hint="How much of the palette’s claim about sides the model makes."
              testId="heart-tint"
              onChoose={(tint) => patch({ heart: { ...settings.heart, tint } })}
            />
            <Pick
              label="cut face"
              value={settings.heart.cutFace}
              options={CUT_FACES}
              hint="What the solid face a cut exposes is painted."
              testId="heart-cut-face"
              onChoose={(cutFace) => patch({ heart: { ...settings.heart, cutFace } })}
            />
          </div>

          <div className="settings__group">
            <div className="gut settings__title">Body opacity</div>
            {!bodyAvailable && (
              <p className="settings__note" data-testid="body-opacity-unavailable">
                No reference chest is bound to this pack, so there is nothing to make more or
                less solid.
              </p>
            )}
            {BODY_ROWS.map(({ control, label }) => (
              <Step
                key={control}
                label={label}
                value={settings.body[control]}
                format={percent}
                disabled={!bodyAvailable}
                hint={`How solid the reference chest’s ${label} is drawn.`}
                testId={`body-opacity-${control}`}
                onStep={(direction) => patch({
                  body: {
                    ...settings.body,
                    [control]: settings.body[control] + direction * 0.02,
                  },
                })}
              />
            ))}
          </div>

          <div className="settings__group">
            <div className="gut settings__title">Lighting</div>
            <Pick
              label="preset"
              value={settings.lighting.preset}
              options={PRESETS}
              hint="How the fixed light rig divides its total between sky, key and fills."
              testId="lighting-preset"
              onChoose={(preset) => patch({ lighting: { ...settings.lighting, preset } })}
            />
            <Step
              label="intensity"
              value={settings.lighting.intensity}
              format={twoPlaces}
              hint="A multiplier on every light in the rig at once."
              testId="lighting-intensity"
              onStep={(direction) => patch({
                lighting: {
                  ...settings.lighting,
                  intensity: settings.lighting.intensity + direction * 0.05,
                },
              })}
            />
            <Step
              label="key offset"
              value={settings.lighting.keyOffsetDeg}
              format={(value) => `${Math.round(value)}°`}
              hint="How far round the view axis the camera-carried key light is turned."
              testId="lighting-key-offset"
              onStep={(direction) => patch({
                lighting: {
                  ...settings.lighting,
                  keyOffsetDeg: settings.lighting.keyOffsetDeg + direction * 15,
                },
              })}
            />
          </div>

          <div className="settings__group">
            <div className="gut settings__title">Beam dim</div>
            {!beamAvailable && (
              <p className="settings__note" data-testid="beam-dim-unavailable">
                No probe on screen, so there is no beam and nothing outside one to dim.
              </p>
            )}
            <Step
              label="luminance"
              value={settings.beamDim.luminance}
              format={percent}
              disabled={!beamAvailable}
              hint="How much light the tissue the beam does not reach keeps."
              testId="beam-dim-luminance"
              onStep={(direction) => patch({
                beamDim: {
                  ...settings.beamDim,
                  luminance: settings.beamDim.luminance + direction * 0.02,
                },
              })}
            />
            <Step
              label="saturation"
              value={settings.beamDim.saturation}
              format={percent}
              disabled={!beamAvailable}
              hint="How much colour the tissue the beam does not reach keeps."
              testId="beam-dim-saturation"
              onStep={(direction) => patch({
                beamDim: {
                  ...settings.beamDim,
                  saturation: settings.beamDim.saturation + direction * 0.02,
                },
              })}
            />
            {/*
              * The shipped default is measured and pinned. A session setting is
              * not, and saying so where the knob is is cheaper than finding out
              * later that a screenshot was taken at 10% saturation.
              */}
            <p className="settings__note" data-testid="beam-dim-note">
              60% and 28% are a measured pair — the closest chamber colours stay 12.8 dE2000
              apart there. Moving them is a session setting and is not measured.
            </p>
          </div>
        </div>
      )}
    </section>
  );
}
