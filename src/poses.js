// Pose library. Each pose overrides some of the base parameters (BASE); joint angles are offsets
// from the standing rest pose.
import { BASE } from './cat.js';

// flS: 0.2 -> flS_L and flS_R
const both = (o) => {
  const r = {};
  for (const [k, v] of Object.entries(o)) {
    if (/^(fl[A-Z]|bl[A-Z]|ikF|ikB|fzF|fzB|fxF|fxB)$/.test(k)) { r[k + '_L'] = v; r[k + '_R'] = v; }
    else r[k] = v;
  }
  return r;
};

export const POSES = {
  // weight slightly shifted, paws not perfectly in line
  stand: both({ neckPitch: -0.26, headPitch: 0.24, fzF_L: 0.05, fzF_R: -0.03, fzB_L: -0.08, fzB_R: 0.05 }),

  sit: both({
    onFloor: 1, metaB: 1, fzF_L: 0.03, fzF_R: 0.0, fzB: 0.56, fxF: -0.06, fxB: 0.06,
    torsoY: 0.72, torsoZ: -0.05, pitch: -0.86, pelvisBend: -0.3, chestBend: 0.16,
    neckPitch: 0.46, headPitch: 0.22,
    tailLay: 1, tailPitch: 0.75, tailYaw: 0.5, tailBendX: 0, tailTipX: 0, tailBendY: 0.27, tailTipY: 0.16, tailWave: 0.03,
  }),

  // paws tucked under the chest
  loaf: both({
    onFloor: 1, ikF: 0, metaB: 1, fzB: 0.5, fxB: 0.04,
    torsoY: 0.5, pitch: -0.04, pelvisBend: -0.42, chestBend: 0.3,
    neckPitch: -0.42, headPitch: 0.16,
    flS: 0.62, flE: -2.45, flW: 2.2, flP: 0.8, flZ: -0.12,
    tailLay: 1, tailPitch: -0.3, tailYaw: 0.35, tailBendX: 0, tailTipX: 0, tailBendY: 0.24, tailTipY: 0.15, tailWave: 0.03,
    lidUp: 0.42, lidLow: 0.18,
  }),

  sphinx: both({
    onFloor: 1, metaB: 1, fzB: 0.5, fxB: 0.05, fzF_L: 0.62, fzF_R: 0.5, fxF: 0.0,
    torsoY: 0.5, pitch: -0.1, pelvisBend: 0.0, chestBend: -0.06,
    neckPitch: -0.1, headPitch: 0.24,
    tailLay: 1, tailPitch: -0.3, tailYaw: 0.25, tailBendX: 0, tailTipX: 0, tailBendY: 0.1, tailTipY: 0.12, tailWave: 0.05,
  }),

  // chest upright, hips rolled over, hind legs stretched out to the side
  side: both({
    onFloor: 1, ikB: 0, fzF_L: 0.66, fzF_R: 0.52,
    torsoY: 0.5, pitch: -0.08, roll: 0.5, pelvisRoll: 0.75, pelvisYaw: 0.35, chestRoll: -0.42, chestYaw: 0.15,
    neckPitch: -0.1, neckRoll: -0.08, headPitch: 0.24,
    blH_L: -0.75, blK_L: 0.55, blA_L: -0.35, blH_R: -0.95, blK_R: 0.35, blA_R: -0.2,
    blZ_L: -0.42, blZ_R: 0.0,
    tailLay: 1, tailPitch: -0.1, tailYaw: 0, tailBendX: 0.02, tailTipX: -0.04, tailBendY: 0.06, tailTipY: 0.2, tailWave: 0.06,
    look: 0.8, lidUp: 0.2,
  }),

  // curled up in a ring, nose to the hind paws, tail around
  sleep: both({
    onFloor: 1, ikF: 0, ikB: 0,
    torsoY: 0.5, roll: 1.25, chestBend: 1.05, pelvisBend: -1.25, chestRoll: 0.1, pelvisRoll: 0.1,
    neckPitch: 0.75, neckRoll: 0.0, headPitch: 0.35, headRoll: 0.1,
    flS_L: 0.35, flE_L: -1.75, flW_L: 0.7, flS_R: 0.1, flE_R: -1.3, flW_R: 0.5,
    blH_L: -0.55, blK_L: 0.75, blA_L: -0.5, blH_R: -0.75, blK_R: 0.75, blA_R: -0.45,
    tailLay: 1, tailPitch: -0.5, tailYaw: 0, tailBendX: -0.17, tailTipX: -0.12, tailBendY: 0, tailWave: 0.02,
    lidUp: 1, lidLow: 1, look: 0, pupil: 0.2, breath: 1.4,
  }),

  back: both({
    onFloor: 1, ikF: 0, ikB: 0,
    torsoY: 0.6, roll: 3.0, chestBend: 0.12, pelvisBend: -0.12, pelvisRoll: -0.25, pelvisYaw: 0.15,
    neckPitch: 0.72, headPitch: -0.35, headRoll: 0.3, neckYaw: 0.2,
    flS: -0.35, flE_L: -0.9, flE_R: -1.25, flW_L: 1.5, flW_R: 1.3, flP: 0.4, flZ: 0.18,
    blH_L: -0.55, blK_L: 0.55, blA_L: -0.25, blH_R: -0.25, blK_R: 0.4, blA_R: -0.2, blZ: 0.5,
    tailLay: 1, tailPitch: 0.1, tailBendX: 0, tailTipX: 0, tailBendY: 0.05, tailTipY: 0.08, tailWave: 0.08,
    look: 0.25, lidUp: 0.3, pupil: 0.75, breath: 1.2,
  }),
};

export function poseOf(name) {
  return { ...BASE, ...(POSES[name] || {}) };
}
export { both };
