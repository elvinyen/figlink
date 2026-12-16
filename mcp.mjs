#!/usr/bin/env node
import { keyPath, endpoint } from './paths.mjs'
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'

const directory = new URL('.', import.meta.url)
const id = { type: 'string' }
const number = { type: 'number' }
const editTool = (name, description, properties, required) => ({
  name, description,
  inputSchema: {
    type: 'object', required: ['edits'], additionalProperties: false,
    properties: { edits: { type: 'array', minItems: 1, maxItems: 500, items: {
      type: 'object', properties: { id, ...properties }, required: ['id', ...required], additionalProperties: false
    } } }
  }
})
const tools = [
  {
    name: 'pair', description: 'Approve first-time Figma pairing using the code displayed in the FigLink panel. Use only the code from the intended file.',
    inputSchema: { type: 'object', properties: { code: { type: 'string' } }, required: ['code'], additionalProperties: false }
  },
  ...[
    ['files', 'List connected Figma files and their routing IDs'],
    ['show_panel', 'Show the plugin panel for the selected Figma file'],
    ['status', 'Check the local Figma plugin connection'],
    ['selection', 'Read the active Figma file, page, selection, and its descendants. Read before editing and again to verify.']
  ].map(([name, description]) => ({ name, description, inputSchema: { type: 'object', properties: {} } })),
  {
    name: 'use_file', description: 'Route this MCP session to a connected Figma file by ID from files',
    inputSchema: { type: 'object', properties: { id }, required: ['id'], additionalProperties: false }
  },
  editTool('text', 'Replace whole text layers in the current Figma selection by node ID', { text: { type: 'string' } }, ['text']),
  editTool('layout', 'Adjust position, size or auto layout in the current Figma selection by node ID', {
    x: number, y: number, width: number, height: number, itemSpacing: number,
    paddingLeft: number, paddingRight: number, paddingTop: number, paddingBottom: number,
    layoutMode: { type: 'string', enum: ['NONE', 'HORIZONTAL', 'VERTICAL'] }
  }, [])
]
let activeFile
async function request(op, args) {
  const key = await readFile(keyPath, 'utf8')
  const response = await fetch(endpoint + '/command', {
    method: 'POST', headers: { authorization: key },
    body: JSON.stringify({ op, args, target: activeFile }), signal: AbortSignal.timeout(23000)
  })
  const result = await response.json()
  if (!response.ok) throw Error(result.error)
  return result.data ?? result
}

let startup
async function startBridge() {
  try { await request('status'); return } catch (error) {
    if (!['ECONNREFUSED', 'ENOENT'].includes(error.cause?.code ?? error.code)) throw error
  }
  const server = spawn(process.execPath, [fileURLToPath(new URL('bridge.mjs', directory))], { stdio: 'ignore' })
  let spawnError
  server.on('error', error => { spawnError = error })
  for (let attempt = 0; attempt < 30; attempt++) {
    if (spawnError) throw spawnError
    await delay(100)
    try { await request('status'); return } catch {}
  }
  throw Error('Could not start the local Figma bridge on port 38474')
}

const send = message => console.log(JSON.stringify({ jsonrpc: '2.0', ...message }))
const input = createInterface({ input: process.stdin })
input.on('close', () => process.exit(0))
input.on('line', async line => {
  let message
  try { message = JSON.parse(line) } catch {
    return send({ id: null, error: { code: -32700, message: 'Invalid JSON' } })
  }
  const { id, method, params } = message ?? {}
  if (id === undefined) return
  const reply = result => send({ id, result })
  if (method === 'initialize') return reply({
    protocolVersion: ['2024-11-05', '2025-03-26', '2025-06-18', '2025-11-25'].includes(params?.protocolVersion)
      ? params.protocolVersion : '2024-11-05',
    capabilities: { tools: {} }, serverInfo: { name: 'figlink', version: '0.4.0' }
  })
  if (method === 'ping') return reply({})
  if (method === 'tools/list') return reply({ tools })
  if (method === 'tools/call' && tools.some(tool => tool.name === params?.name)) {
    try {
      await (startup ??= startBridge().finally(() => { startup = undefined }))
      let data
      if (params.name === 'pair') {
        data = await request('pair', params.arguments?.code?.trim().toLowerCase())
      } else if (params.name === 'use_file') {
        const { files } = await request('files')
        data = files.find(file => file.id === params.arguments?.id)
        if (!data) throw Error('File is offline or ID is unknown. Run files first.')
        activeFile = data.id
      } else {
        if (!activeFile && !['status', 'files'].includes(params.name)) {
          const { files } = await request('files')
          if (files.length !== 1) {
            throw Error(files.length ? 'Multiple files connected. Run files and use_file.' : 'Open FigLink in Figma.')
          }
          activeFile = files[0].id
        }
        data = await request(params.name, params.arguments?.edits)
      }
      return reply({ content: [{ type: 'text', text: JSON.stringify(data, null, 2) }] })
    } catch (error) {
      return reply({ isError: true, content: [{ type: 'text', text: error.message }] })
    }
  }
  send({ id, error: { code: -32601, message: 'Unknown method or tool' } })
})
