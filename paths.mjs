import { homedir } from 'node:os'
import { join } from 'node:path'

export const stateDirectory = process.env.FIGMA_RELAY_STATE_DIR || join(homedir(), '.figma-relay')
export const keyPath = join(stateDirectory, 'local.key')
export const approvalsPath = join(stateDirectory, 'devices.json')
export const endpoint = 'http://localhost:38474'
