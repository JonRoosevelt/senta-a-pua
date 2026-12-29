/// <reference types="vite/client" />

declare const __VERCEL_PREVIEW_BUILD__: boolean;
declare const __PREVIEW_HOSTS__: string[];
declare const __STAGING_BUILD__: boolean;

interface ImportMetaEnv {
  readonly VITE_QA?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
