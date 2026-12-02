/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Origin of the Hono API, for example http://localhost:3000. Public. Never place a secret here. */
  readonly VITE_API_BASE_URL?: string;
}
