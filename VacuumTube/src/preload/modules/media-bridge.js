//shows what's playing in the windows media controls, and lets FluentFlyout control it through the local websocket server (src/media-bridge)

const { ipcRenderer } = require('electron')
const configManager = require('../config')
const rcMod = require('../util/resolveCommandModifiers')
const xhrModifiers = require('../util/xhrModifiers')
const { findActiveSegment } = require('../../media-bridge/protocol')
const config = configManager.get()

const VIDEO_EVENTS = [ 'play', 'playing', 'pause', 'seeked', 'timeupdate', 'durationchange', 'loadedmetadata', 'emptied' ]
const MAX_POSITION_DRIFT = 2;
const MAX_REMEMBERED_VIDEOS = 200;

const LIKE_REQUESTS = {
    '/youtubei/v1/like/like': 'LIKE',
    '/youtubei/v1/like/dislike': 'DISLIKE',
    '/youtubei/v1/like/removelike': 'INDIFFERENT'
}

const finite = (value) => Number.isFinite(value) ? value : 0;

const getText = (text) => text?.simpleText ?? text?.runs?.map((r) => r.text).join('') ?? '';

function getLikeButton(json) {
    let actions = json.transportControls?.transportControlsRenderer?.engagementActions;
    return actions?.find((a) => a.type === 'TRANSPORT_CONTROLS_BUTTON_TYPE_LIKE_BUTTON')?.button?.likeButtonRenderer;
}

function getMetadata(json) {
    for (let section of json.contents?.singleColumnWatchNextResults?.results?.results?.contents ?? []) {
        for (let item of section.itemSectionRenderer?.contents ?? []) {
            if (item.videoMetadataRenderer) return item.videoMetadataRenderer;
        }
    }
}

module.exports = () => {
    if (process.platform !== 'win32') return;

    const videos = new Map() //video id -> { title, artist, likeStatus, likeCommand }

    let player = null;
    let video = null;
    let videoId = null;
    let segments = []
    let lastSent = null;
    let lastPosition = {}

    function remember(id, info) {
        videos.set(id, { ...videos.get(id), ...info })
        if (videos.size > MAX_REMEMBERED_VIDEOS) videos.delete(videos.keys().next().value)
    }

    //the player doesn't know the title on leanback, and the like button is only rendered while the controls are open, so both come from the requests instead
    xhrModifiers.addResponseModifier((url, text) => {
        if (!url.includes('/youtubei/v1/next')) return;

        let json = JSON.parse(text)
        let id = json.currentVideoEndpoint?.watchEndpoint?.videoId;
        if (!id) return;

        let metadata = getMetadata(json)
        let likeButton = getLikeButton(json)

        remember(id, {
            title: getText(metadata?.title),
            artist: getText(metadata?.owner?.videoOwnerRenderer?.title),
            likeStatus: likeButton?.likeStatus,
            likeCommand: likeButton?.likeCommand
        })
        update()
    })

    xhrModifiers.addRequestModifier((url, body) => {
        let path = Object.keys(LIKE_REQUESTS).find((p) => url.includes(p))
        if (path && typeof body === 'string') {
            let id = JSON.parse(body).target?.videoId;
            if (id) {
                remember(id, { likeStatus: LIKE_REQUESTS[path] })
                update()
            }
        }

        return body;
    })

    function toggleLike() {
        let current = videos.get(videoId)
        if (!current?.likeStatus) return;

        if (current.likeStatus === 'LIKE') {
            rcMod.resolveCommand({ likeEndpoint: { status: 'INDIFFERENT', target: { videoId } } })
        } else {
            rcMod.resolveCommand(current.likeCommand ?? { likeEndpoint: { status: 'LIKE', target: { videoId } } }) //youtube's own command asks to sign in when signed out
        }
    }

    function isWatching() {
        return new URL(location.hash.substring(1), location.href).pathname === '/watch';
    }

    function handleCommand({ action, value }) {
        if (!player || !isWatching()) return;

        if (action === 'togglePlay') {
            if (video?.paused) player.playVideo()
            else player.pauseVideo()
        } else if (action === 'next') {
            rcMod.resolveCommand({ signalAction: { signal: 'PLAYER_PLAY_NEXT' } })
        } else if (action === 'prev') {
            rcMod.resolveCommand({ signalAction: { signal: 'PLAYER_PLAY_PREVIOUS' } })
        } else if (action === 'seek') {
            player.seekTo(value, true)
        } else if (action === 'toggleLike') {
            toggleLike()
        } else if (action === 'skipSegment') {
            let segment = findActiveSegment(segments, player.getCurrentTime())
            if (segment) player.seekTo(segment[1], true)
        }
    }

    function getState() {
        let state = {
            type: 'state',
            app: 'vacuumtube',
            title: '',
            artist: '',
            artwork: '',
            isPlaying: false,
            isLiked: false,
            progress: 0,
            duration: 0,
            sponsorBlockActive: false
        }

        if (!videoId) return state;

        let current = videos.get(videoId)
        let time = finite(player.getCurrentTime())

        state.title = current?.title || '';
        state.artist = current?.artist || '';
        state.artwork = `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`
        state.isPlaying = !!video && !video.paused && !video.ended;
        state.isLiked = current?.likeStatus === 'LIKE';
        state.progress = Math.floor(time)
        state.duration = Math.floor(finite(player.getDuration()))
        state.sponsorBlockActive = !!findActiveSegment(segments, time)

        return state;
    }

    function updateMediaSession(state) {
        let session = navigator.mediaSession;

        if (!state.title) {
            if (session.metadata) {
                session.metadata = null;
                session.playbackState = 'none';
                lastPosition = {}
            }

            return;
        }

        let current = session.metadata;
        if (current?.title !== state.title || current.artist !== state.artist || current.artwork[0]?.src !== state.artwork) {
            session.metadata = new MediaMetadata({
                title: state.title,
                artist: state.artist,
                artwork: [ { src: state.artwork, sizes: '480x360', type: 'image/jpeg' } ]
            })

            session.setActionHandler('play', () => player.playVideo())
            session.setActionHandler('pause', () => player.pauseVideo())
            session.setActionHandler('nexttrack', () => handleCommand({ action: 'next' }))
            session.setActionHandler('previoustrack', () => handleCommand({ action: 'prev' }))
            session.setActionHandler('seekto', ({ seekTime }) => handleCommand({ action: 'seek', value: seekTime }))
        }

        session.playbackState = state.isPlaying ? 'playing' : 'paused';
        updatePosition(state)
    }

    //windows advances the position by itself, so it's only sent when it would be wrong
    function updatePosition({ duration, progress, isPlaying }) {
        if (duration <= 0) return;

        let rate = video?.playbackRate || 1;
        let now = performance.now() / 1000;
        let expected = lastPosition.progress + (lastPosition.isPlaying ? (now - lastPosition.time) * lastPosition.rate : 0)

        if (
            lastPosition.duration === duration
            && lastPosition.rate === rate
            && lastPosition.isPlaying === isPlaying
            && Math.abs(expected - progress) < MAX_POSITION_DRIFT
        ) return;

        lastPosition = { duration, progress, isPlaying, rate, time: now }
        navigator.mediaSession.setPositionState({ duration, position: Math.min(progress, duration), playbackRate: rate })
    }

    function attachToVideo() {
        let current = document.querySelector('video')
        if (current === video) return;

        for (let event of VIDEO_EVENTS) {
            video?.removeEventListener(event, update)
            current?.addEventListener(event, update)
        }

        video = current;
    }

    function update() {
        player = document.querySelector('.html5-video-player')
        attachToVideo()

        let id = (config.media_bridge && isWatching() && player?.getVideoData?.()?.video_id) || null;
        if (id !== videoId) {
            videoId = id;
            segments = []

            if (id) {
                ipcRenderer.invoke('media-bridge-segments', id).then((found) => {
                    if (videoId !== id) return; //another video started before this finished

                    segments = found;
                    update()
                })
            }
        }

        let state = getState()
        updateMediaSession(state)

        let serialized = JSON.stringify(state)
        if (serialized === lastSent) return;

        lastSent = serialized;
        ipcRenderer.send('media-bridge-state', state)
    }

    ipcRenderer.on('media-bridge-command', (event, command) => handleCommand(command))
    setInterval(update, 1000)
}
