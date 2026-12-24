import React from 'react';
import { Activity, RefreshCw } from 'lucide-react';
import { MidiDeviceInfo } from '../audio/midiEngine';
import { useI18n } from '../i18n';

export interface MidiSettingsPanelProps {
  supported: boolean;
  inputs: MidiDeviceInfo[];
  outputs: MidiDeviceInfo[];
  inputId: string | null;
  outputId: string | null;
  hwToApp: boolean;
  appToHw: boolean;
  polyAudition: boolean;
  touchVelocity: boolean;
  fixedVelocity: number;
  activityTick: number;
  error: string | null;
  isLightMode?: boolean;
  /** Short label of the selected machine, e.g. "SP-555". */
  deviceLabel?: string;
  onRefresh: () => void;
  onSelectInput: (id: string | null) => void;
  onSelectOutput: (id: string | null) => void;
  onToggleHwToApp: () => void;
  onToggleAppToHw: () => void;
  onTogglePoly: () => void;
  onToggleTouchVelocity: () => void;
  onFixedVelocityChange: (v: number) => void;
  onTestPad: () => void;
}

/** Web MIDI bridge panel: play app samples from HW pads and vice-versa. */
export const MidiSettingsPanel: React.FC<MidiSettingsPanelProps> = ({
  supported,
  inputs,
  outputs,
  inputId,
  outputId,
  hwToApp,
  appToHw,
  polyAudition,
  touchVelocity,
  fixedVelocity,
  activityTick,
  error,
  isLightMode = false,
  deviceLabel,
  onRefresh,
  onSelectInput,
  onSelectOutput,
  onToggleHwToApp,
  onToggleAppToHw,
  onTogglePoly,
  onToggleTouchVelocity,
  onFixedVelocityChange,
  onTestPad,
}) => {
  const { t } = useI18n();
  const state = (on: boolean) => t(on ? 'common.on' : 'common.off');
  const selectCls = `w-full border rounded-lg px-2 py-1.5 text-xs font-mono focus:outline-none focus:ring-1 focus:ring-amber-500 ${
    isLightMode ? 'bg-white border-zinc-300 text-zinc-900' : 'bg-neutral-950 border-neutral-700 text-neutral-100'
  }`;

  const toggleCls = (on: boolean) =>
    `flex-1 py-1.5 rounded-lg text-[11px] font-mono font-bold border cursor-pointer ${
      on
        ? 'bg-amber-500/20 border-amber-500 text-amber-500'
        : isLightMode
        ? 'bg-white border-zinc-300 text-zinc-500'
        : 'bg-neutral-900 border-neutral-700 text-neutral-500'
    }`;

  return (
    <div>
      <div className="flex items-center gap-2.5 mb-3">
        <div>
          <h3 className="font-['Chakra_Petch',_sans-serif] font-bold text-base">{t('midi.title')}</h3>
          <p className="text-[11px] font-mono text-amber-500 flex items-center gap-1.5">
            <Activity key={activityTick} className="w-3 h-3 animate-pulse" />
            {inputId || outputId ? t('midi.connected') : t('midi.notConnected')}
          </p>
        </div>
      </div>

      {!supported ? (
        <p className="text-xs font-mono opacity-80 leading-relaxed">
          {t('midi.unsupported')}
        </p>
      ) : (
        <div className="space-y-2.5 text-xs font-mono">
          <div className="flex items-center justify-between">
            <span className="opacity-70">{t('midi.ports')}</span>
            <button
              type="button"
              onClick={onRefresh}
              className="flex items-center gap-1 opacity-70 hover:opacity-100 hover:text-amber-500 cursor-pointer"
            >
              <RefreshCw className="w-3 h-3" />
              <span>{t('midi.rescan')}</span>
            </button>
          </div>

          <div>
            <label className="block text-[10px] uppercase opacity-70 mb-1">{t('midi.input')}</label>
            <select
              value={inputId ?? ''}
              onChange={(e) => onSelectInput(e.target.value || null)}
              className={selectCls}
            >
              <option value="">{t('common.none')}</option>
              {inputs.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-[10px] uppercase opacity-70 mb-1">{t('midi.output')}</label>
            <select
              value={outputId ?? ''}
              onChange={(e) => onSelectOutput(e.target.value || null)}
              className={selectCls}
            >
              <option value="">{t('common.none')}</option>
              {outputs.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
          </div>

          <div className="flex gap-2 pt-1">
            <button type="button" onClick={onToggleHwToApp} className={toggleCls(hwToApp)}>
              {t('midi.hwToApp', { state: state(hwToApp) })}
            </button>
            <button type="button" onClick={onToggleAppToHw} className={toggleCls(appToHw)}>
              {t('midi.appToHw', { state: state(appToHw) })}
            </button>
            <button
              type="button"
              onClick={onTogglePoly}
              title={t('midi.polyHint')}
              className={toggleCls(polyAudition)}
            >
              {t('midi.poly', { state: state(polyAudition) })}
            </button>
          </div>
          <div className="flex gap-2 pt-1">
            <button
              type="button"
              onClick={onToggleTouchVelocity}
              title={t('midi.touchVelHint')}
              className={toggleCls(touchVelocity)}
            >
              {t('midi.touchVel', { state: state(touchVelocity) })}
            </button>
            <div className="flex-1 flex items-center gap-1">
              <button
                type="button"
                onClick={() => onFixedVelocityChange(Math.max(1, fixedVelocity - 1))}
                className={`w-6 h-6 rounded font-mono font-bold cursor-pointer ${
                  isLightMode ? 'bg-zinc-200 hover:bg-zinc-300' : 'bg-neutral-800 hover:bg-neutral-700 text-amber-400'
                }`}
              >
                −
              </button>
              <span className="flex-1 text-center text-xs font-mono font-bold text-amber-500" title={t('midi.velHint')}>
                {t('midi.vel', { value: fixedVelocity })}
              </span>
              <button
                type="button"
                onClick={() => onFixedVelocityChange(Math.min(127, fixedVelocity + 1))}
                className={`w-6 h-6 rounded font-mono font-bold cursor-pointer ${
                  isLightMode ? 'bg-zinc-200 hover:bg-zinc-300' : 'bg-neutral-800 hover:bg-neutral-700 text-amber-400'
                }`}
              >
                +
              </button>
            </div>
          </div>
          <p className="text-[10px] opacity-60 leading-relaxed">{t('midi.help')}</p>

          <button
            type="button"
            onClick={onTestPad}
            disabled={!outputId}
            className="w-full py-1.5 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-40 text-black text-xs font-mono font-bold cursor-pointer"
          >
            {t('midi.test')}
          </button>

          {error && <p className="text-[11px] text-red-500">{error}</p>}

          <p className="text-[10px] opacity-60 leading-relaxed">
            {t('midi.sp555Help')}
            <br />
            {t('midi.noSignal')}
          </p>
        </div>
      )}
    </div>
  );
};
