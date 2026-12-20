const assert = require('node:assert/strict')
const test = require('node:test')
const { parseCommand, findActiveSegment, mergeSegments } = require('../src/media-bridge/protocol.js')

test('valid media bridge commands are accepted', () => {
    assert.deepEqual(parseCommand('{"type":"command","action":"toggleLike","value":0}'), { type: 'command', action: 'toggleLike' })
    assert.deepEqual(parseCommand('{"type":"command","action":"seek","value":12.5}'), { type: 'command', action: 'seek', value: 12.5 })
})

test('invalid media bridge commands are rejected', () => {
    for (let message of [ 'nope', 'null', '{}', '{"type":"command","action":"quit"}', '{"type":"command","action":"seek"}', '{"type":"command","action":"seek","value":-1}' ]) {
        assert.equal(parseCommand(message), null)
    }
})

test('overlapping segments are merged and found by time', () => {
    let segments = mergeSegments([ [ 50, 60 ], [ 0, 10 ], [ 5, 20 ], [ 6, 8 ] ])
    assert.deepEqual(segments, [ [ 0, 20 ], [ 50, 60 ] ])
    assert.deepEqual(findActiveSegment(segments, 15), [ 0, 20 ])
    assert.equal(findActiveSegment(segments, 20), undefined)
    assert.equal(findActiveSegment(segments, 60), undefined)
})
