import { Mk2PadParams } from '../types/sp404';

/**
 * Build the 199-byte pad block the MK2 expects after a sample import.
 *
 * Layout (from the reverse-engineered protocol):
 *   0..2   1E pad:u16
 *   3..174 43 × u32 LE fields (parameter id = 0x66 + field index, 0x7C absent)
 *   175..198 name, 24 bytes, space padded, NUL at 198
 *
 * Fields 27, 29 and 33 are runtime-derived values observed on hardware
 * (BPM, 1, 100); they are filled the same way.
 */
export function buildMk2PadBlock199(
  padIndex: number,
  name: string,
  smpSize: number,
  params: Mk2PadParams
): Uint8Array {
  const out = new Uint8Array(199);
  const view = new DataView(out.buffer);
  out[0] = 0x1e;
  out[1] = padIndex & 0xff;
  out[2] = (padIndex >> 8) & 0xff;

  const set = (field: number, value: number) => {
    view.setUint32(3 + field * 4, value >>> 0, true);
  };

  set(0, smpSize); // SMP size in bytes
  set(1, 512); // start
  set(2, smpSize); // end
  set(3, params.volume);
  set(4, params.gate ? 1 : 0);
  // Ping-pong is a loop playback mode; force LOOP on so the machine's LOOP
  // indicator follows the Play Mode choice.
  set(5, params.loop || params.pingPong ? 0x7fffffff : 0);
  set(6, 1);
  set(7, params.muteGroup);
  set(8, params.bpmSync ? 1 : 0);
  set(9, params.bpm);
  // Field 10 is the trigger/mode flag word (id 0x70). Bit 2 was present on
  // hardware-imported blocks; keep it while exposing Fixed Velocity (bit 0)
  // and Chromatic mode (bits 3/4).
  const chromaticBits =
    params.chromaticMode === 1 ? 0x08 : params.chromaticMode === 2 ? 0x10 : 0;
  set(10, 0x04 | (params.fixedVelocity ? 0x01 : 0) | chromaticBits);
  set(11, 512); // loop top
  set(12, 0);
  set(13, params.pitch);
  set(14, params.fine);
  const direction = params.pingPong
    ? params.reverse
      ? 3
      : 2
    : params.reverse
    ? 1
    : 0;
  set(15, direction);
  // Field 16 is SPEED (10000 = 100%). In VINYL mode the machine drives the
  // audible pitch from SPEED, so derive it from the app's PITCH/FINE. Field
  // 17 is the VINYL mode flag and must follow the pad setting instead of
  // always sending SEMI.
  const semis = Math.max(-12, Math.min(7, params.pitch + params.fine / 100));
  set(
    16,
    params.vinyl
      ? Math.max(5000, Math.min(15000, Math.round(10000 * Math.pow(2, semis / 12))))
      : Math.max(5000, Math.min(15000, Math.round(params.timeStretch)))
  );
  set(17, params.vinyl ? 1 : 0);
  set(18, params.pan);
  set(19, params.linkGroup);
  set(20, params.bus);
  set(21, Math.max(0, Math.min(10, Math.round(params.roll))));
  set(22, Math.max(0, Math.min(127, Math.round(params.attack))));
  set(23, Math.max(1, Math.min(100, Math.round(params.hold))));
  set(24, params.release);
  set(27, params.bpm);
  set(29, 1);
  set(33, 100);

  const clean = name.slice(0, 23);
  for (let i = 0; i < 24; i++) {
    out[175 + i] = i < clean.length ? clean.charCodeAt(i) & 0xff : 0x20;
  }
  out[198] = 0;
  return out;
}
