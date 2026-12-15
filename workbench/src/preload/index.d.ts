import type { OrcaFlowApi } from './index'

declare global {
  interface Window {
    orcaFlow: OrcaFlowApi
  }
}

export {}
