const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const test = require('node:test')
const { DEFAULT_RULES, parseRules, create } = require('../src/adblock-rules.js')

const newer = { ...DEFAULT_RULES, version: 5, playerKeys: [ 'playerAds', 'newAds' ] }

function setup(t, response, options = {}) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vacuumtube-rules-'))
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
    t.mock.method(console, 'warn', () => {})
    t.mock.method(console, 'log', () => {})

    const changes = []
    const requests = []
    const deps = {
        file: path.join(dir, 'rules.json'),
        fetch: async (url) => {
            requests.push(url)
            if (response instanceof Error) throw response;
            return { ok: response.ok ?? true, status: response.status ?? 200, text: async () => response.text };
        },
        isEnabled: () => options.enabled ?? true,
        onChange: (rules) => changes.push(rules)
    }

    return { deps, changes, requests };
}

test('newer rules are applied and survive a restart', async (t) => {
    const { deps, changes } = setup(t, { text: JSON.stringify(newer) })
    const rules = create(deps)
    assert.deepEqual(rules.get(), DEFAULT_RULES)

    assert.equal(await rules.update(), true)
    assert.deepEqual(rules.get(), newer)
    assert.deepEqual(changes, [ newer ])
    assert.deepEqual(create(deps).get(), newer)
})

test('rules are kept when offline, missing, invalid or older', async (t) => {
    for (const response of [
        new Error('offline'),
        { ok: false, status: 404, text: JSON.stringify(newer) },
        { text: '<html>' },
        { text: JSON.stringify({ ...newer, playerKeys: 'playerAds' }) },
        { text: JSON.stringify({ ...newer, version: 1 }) }
    ]) {
        const { deps, changes } = setup(t, response)
        const rules = create(deps)
        assert.equal(await rules.update(), false)
        assert.deepEqual(rules.get(), DEFAULT_RULES)
        assert.equal(changes.length, 0)
        assert.equal(fs.existsSync(deps.file), false)
    }
})

test('nothing is downloaded while the adblocker is off', async (t) => {
    const { deps, requests } = setup(t, { text: JSON.stringify(newer) }, { enabled: false })
    assert.equal(await create(deps).update(), false)
    assert.equal(requests.length, 0)
})

test('only plain names are allowed in rules', () => {
    assert.deepEqual(parseRules(JSON.stringify(newer)), newer)
    for (const name of [ '', '__proto__', 'a.b', 'alert(1)', 5, null ]) {
        assert.equal(parseRules(JSON.stringify({ ...newer, playerKeys: [ name ] })), null)
    }
})

test('the published rules file is valid', (t) => {
    const published = path.join(__dirname, '../../adblock-rules.json')
    if (!fs.existsSync(published)) return t.skip('not in the Barbeat repository');
    assert.ok(parseRules(fs.readFileSync(published, 'utf-8')))
})
