'use strict'
const { contextBridge, ipcRenderer } = require('electron')

// Minimal, strictly scoped CommonJS preload bridge compatible with Electron sandbox: true.
// Never expose raw Node APIs or unrestricted ipcRenderer.
contextBridge.exposeInMainWorld('WylDesktop', {
  platform: process.platform,
  invoke(method, params = {}) {
    if (typeof method !== 'string' || !method) {
      return Promise.reject(new Error('无效的方法名'))
    }
    return ipcRenderer.invoke('wyl:invoke', method, params)
  },
  onEvent(listener) {
    if (typeof listener !== 'function') return () => {}
    const wrapped = (_event, payload) => listener(payload)
    ipcRenderer.on('wyl:event', wrapped)
    return () => ipcRenderer.removeListener('wyl:event', wrapped)
  },
  respondHostTrust(requestId, approved) {
    ipcRenderer.send('wyl:host-trust-reply', { requestId, approved: approved === true })
  },
})
