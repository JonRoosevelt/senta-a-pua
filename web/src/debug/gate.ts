export const DEBUG_GATE: boolean =
  import.meta.env.DEV ||
  (import.meta.env.VITE_QA === '1' &&
    typeof location !== 'undefined' &&
    new URLSearchParams(location.search).get('debug') === '1');
