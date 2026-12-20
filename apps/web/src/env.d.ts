/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_API_BASE_URL?: string;
  readonly VITE_DEMO_WORLD_ID?: string;
  readonly VITE_LOCAL_DEMO_MODE?: string;
  readonly VITE_FRESH_START?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
