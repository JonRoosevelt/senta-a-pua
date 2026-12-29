import { isPrivatePreviewHost } from '../mission/previewMissions.ts';

const QA_BUILD = import.meta.env.MODE === 'qa' && import.meta.env.VITE_QA === '1';
export const PRIVATE_PREVIEW = __VERCEL_PREVIEW_BUILD__ && isPrivatePreviewHost(window.location, __PREVIEW_HOSTS__);
export const ADMIN_ENABLED = import.meta.env.DEV || QA_BUILD || (__STAGING_BUILD__ && PRIVATE_PREVIEW);
export const DEBUG_GATE: boolean =
  import.meta.env.DEV ||
  (QA_BUILD && typeof location !== 'undefined' && new URLSearchParams(location.search).get('debug') === '1');

export const LAB_PREVIEW = import.meta.env.MODE !== 'qa' && PRIVATE_PREVIEW;
export const LAB_URL = QA_BUILD ? '/?debug=1&gym=lab' : import.meta.env.DEV || LAB_PREVIEW ? '/?gym=lab' : null;

export const LAB_ACTIVE = (DEBUG_GATE || LAB_PREVIEW) && typeof location !== 'undefined' &&
  new URLSearchParams(location.search).get('gym') === 'lab';
export const SUZZARA_GYM = LAB_ACTIVE && new URLSearchParams(location.search).get('exercise') === 'suzzara';
export const SUFFOLK_GYM = LAB_ACTIVE && new URLSearchParams(location.search).get('exercise') === 'suffolk';
export const PIAVE_GYM = LAB_ACTIVE && new URLSearchParams(location.search).get('exercise') === 'piave';
