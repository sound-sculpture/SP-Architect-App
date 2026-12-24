import {
  ALL_BANK_IDS,
  BankId,
  BankPads,
  Mk2BankDefaults,
  OgBankDefaults,
  ProjectBanks,
  Sp303BankDefaults,
  Sp555BankDefaults,
  SxBankDefaults,
} from '../types/sp404';

export interface ProjectSnapshot {
  banks: ProjectBanks;
  setName: string;
  mk2BankDefaults: Record<BankId, Mk2BankDefaults>;
  sxBankDefaults: Record<BankId, SxBankDefaults>;
  ogBankDefaults: Record<BankId, OgBankDefaults>;
  sp303BankDefaults: Record<BankId, Sp303BankDefaults>;
  sp555BankDefaults: Record<BankId, Sp555BankDefaults>;
}

/** Shallow-clone bank maps and per-pad settings, while sharing heavy audio objects. */
export function cloneBanks(banks: ProjectBanks): ProjectBanks {
  const out = {} as ProjectBanks;
  for (const bank of ALL_BANK_IDS) {
    const src = banks[bank] || {};
    const dst: BankPads = {};
    for (const [key, sample] of Object.entries(src)) {
      const pad = Number(key);
      if (!sample) {
        dst[pad] = null;
        continue;
      }
      dst[pad] = {
        ...sample,
        waveform: Array.isArray(sample.waveform) ? sample.waveform.slice() : sample.waveform,
        waveformPeaks: Array.isArray(sample.waveformPeaks)
          ? sample.waveformPeaks.slice()
          : sample.waveformPeaks,
        mk2: sample.mk2 ? { ...sample.mk2 } : sample.mk2,
        sx: sample.sx ? { ...sample.sx } : sample.sx,
        og: sample.og ? { ...sample.og } : sample.og,
        sp555: sample.sp555 ? { ...sample.sp555 } : sample.sp555,
        sp303: sample.sp303 ? { ...sample.sp303 } : sample.sp303,
      };
    }
    out[bank] = dst;
  }
  return out;
}

export function cloneBankDefaults<T extends object>(
  defaults: Record<BankId, T>
): Record<BankId, T> {
  const out = {} as Record<BankId, T>;
  for (const bank of ALL_BANK_IDS) out[bank] = { ...defaults[bank] };
  return out;
}

export function cloneProjectSnapshot(snapshot: ProjectSnapshot): ProjectSnapshot {
  return {
    banks: cloneBanks(snapshot.banks),
    setName: snapshot.setName,
    mk2BankDefaults: cloneBankDefaults(snapshot.mk2BankDefaults),
    sxBankDefaults: cloneBankDefaults(snapshot.sxBankDefaults),
    ogBankDefaults: cloneBankDefaults(snapshot.ogBankDefaults),
    sp303BankDefaults: cloneBankDefaults(snapshot.sp303BankDefaults),
    sp555BankDefaults: cloneBankDefaults(snapshot.sp555BankDefaults),
  };
}
