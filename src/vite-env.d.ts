/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Cloudflare Web Analytics site token; analytics stays off when unset. */
  readonly VITE_CF_ANALYTICS_TOKEN?: string;
}
