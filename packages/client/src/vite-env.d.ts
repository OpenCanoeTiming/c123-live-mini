/// <reference types="vite/client" />

/** The client's package version, defined by the build (vite.config.ts). */
declare const __APP_VERSION__: string;

interface ImportMetaEnv {
  readonly VITE_APP_NAME?: string;
  readonly VITE_APP_SUBTITLE?: string;
  readonly VITE_HOME_LINK?: string;
  readonly VITE_HOME_LINK_LABEL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
