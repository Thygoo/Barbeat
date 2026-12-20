//local websocket server that lets FluentFlyout show and control what's playing

const crypto = require('crypto')
const electron = require('electron')
const { WebSocket, WebSocketServer } = require('ws')
const { parseCommand, mergeSegments } = require('./protocol.js')

const HOST = '127.0.0.1'
const PORT = 9865;
const RETRY_DELAY = 10000;
const SEGMENT_CATEGORIES = [ 'sponsor', 'selfpromo', 'interaction', 'intro', 'outro', 'preview', 'hook', 'filler', 'music_offtopic' ]

let server = null;
let retryTimeout = null;
let lastState = null;
let getWindow;

function start() {
    if (server) return;

    server = new WebSocketServer({
        host: HOST,
        port: PORT,
        maxPayload: 4096,
        verifyClient: ({ origin }) => !origin //browsers always send an origin and native clients don't, otherwise any website could connect to this
    })

    server.on('connection', (socket) => {
        socket.on('error', (err) => console.warn('[Media Bridge] Client error', err))
        socket.on('message', (data) => {
            let command = parseCommand(data.toString())
            if (command) sendToWindow('media-bridge-command', command)
        })

        if (lastState) socket.send(lastState)
    })

    server.on('error', (err) => {
        console.error(`[Media Bridge] Failed to listen on port ${PORT}, retrying`, err)
        stop()
        retryTimeout = setTimeout(start, RETRY_DELAY)
    })
}

function stop() {
    clearTimeout(retryTimeout)

    if (!server) return;
    for (let client of server.clients) client.terminate()
    server.close()
    server = null;
}

function setEnabled(enabled) {
    if (enabled) start()
    else stop()
}

function sendToWindow(channel, ...args) {
    let win = getWindow()
    if (win && !win.isDestroyed()) win.webContents.send(channel, ...args)
}

function broadcast(state) {
    let message = JSON.stringify(state)
    if (message === lastState) return;
    lastState = message;

    for (let client of server?.clients ?? []) {
        if (client.readyState === WebSocket.OPEN) client.send(message)
    }
}

//only the start of the video id's hash is sent, so sponsorblock can't tell which video is being watched
async function getSegments(videoId) {
    let prefix = crypto.createHash('sha256').update(videoId).digest('hex').slice(0, 4)
    let params = new URLSearchParams({ categories: JSON.stringify(SEGMENT_CATEGORIES), actionTypes: '["skip"]' })

    let res = await electron.net.fetch(`https://sponsor.ajay.app/api/skipSegments/${prefix}?${params}`, { signal: AbortSignal.timeout(10000) })
    if (res.status === 404) return []; //no segments for this prefix
    if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);

    let videos = await res.json()
    let video = videos.find((v) => v.videoID === videoId)
    return mergeSegments((video?.segments ?? []).map((s) => s.segment));
}

function setup(options) {
    getWindow = options.getWindow;

    electron.ipcMain.on('media-bridge-state', (event, state) => broadcast(state))

    electron.ipcMain.handle('media-bridge-segments', async (event, videoId) => {
        try {
            return await getSegments(videoId);
        } catch (err) {
            console.error('[Media Bridge] Failed to get segments', err)
            return [];
        }
    })

    setEnabled(options.enabled)
}

module.exports = {
    setup,
    setEnabled
}
