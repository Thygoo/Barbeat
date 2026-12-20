//what the adblocker removes, updated from the web so it can be fixed without a new release. it's only ever data, never code

const fs = require('fs')

const RULES_URL = 'https://raw.githubusercontent.com/Thygoo/Barbeat/main/adblock-rules.json'
const UPDATE_INTERVAL = 6 * 60 * 60 * 1000;
const MAX_SIZE = 64 * 1024;
const MAX_NAMES = 100;
const NAME = /^[A-Za-z][A-Za-z0-9_]{1,63}$/

const DEFAULT_RULES = {
    version: 1,
    playerKeys: [ 'playerAds', 'adPlacements', 'adSlots' ], //removed from video responses
    feedRenderers: [ 'adSlotRenderer', 'promoShelfRenderer' ], //items with any of these are removed from feeds
    feedContentTypes: [ 'TILE_CONTENT_TYPE_VIDEO_AD' ] //same, but for tiles
}

//returns null unless everything is valid, so a broken file never replaces working rules
function parseRules(text) {
    if (typeof text !== 'string' || text.length > MAX_SIZE) return null;

    let data;
    try {
        data = JSON.parse(text)
    } catch {
        return null;
    }

    if (!Number.isSafeInteger(data?.version) || data.version < 1) return null;

    let rules = { version: data.version }
    for (let key of [ 'playerKeys', 'feedRenderers', 'feedContentTypes' ]) {
        let names = data[key]
        if (!Array.isArray(names) || names.length > MAX_NAMES) return null;
        if (!names.every((name) => typeof name === 'string' && NAME.test(name))) return null;
        rules[key] = names;
    }

    return rules;
}

function create({ file, fetch, isEnabled, onChange }) {
    let rules = DEFAULT_RULES;
    let timer = null;

    try {
        let cached = parseRules(fs.readFileSync(file, 'utf-8'))
        if (cached && cached.version > rules.version) rules = cached;
    } catch {} //nothing was downloaded yet

    async function update() {
        if (!isEnabled()) return false;

        try {
            let res = await fetch(RULES_URL, { signal: AbortSignal.timeout(15000), cache: 'no-cache' })
            if (!res.ok) throw new Error(`HTTP ${res.status}`);

            let latest = parseRules(await res.text())
            if (!latest) throw new Error('the downloaded rules are not valid');
            if (latest.version <= rules.version) return false;

            rules = latest;
            console.log(`[Adblock] Updated rules to version ${rules.version}`)
            onChange(rules)
            fs.writeFileSync(file, JSON.stringify(rules))
            return true;
        } catch (err) {
            console.warn('[Adblock] Failed to update rules, keeping the current ones', err)
            return false;
        }
    }

    return {
        get: () => rules,
        update,
        start() {
            update()
            timer = setInterval(update, UPDATE_INTERVAL)
            timer.unref?.()
        },
        stop: () => clearInterval(timer)
    };
}

module.exports = {
    DEFAULT_RULES,
    parseRules,
    create
}
