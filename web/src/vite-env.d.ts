/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_QA?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
