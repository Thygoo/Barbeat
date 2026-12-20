//messages shared with FluentFlyout (and pear-desktop), used by both the main process and the preload

const ACTIONS = [ 'togglePlay', 'next', 'prev', 'seek', 'toggleLike', 'skipSegment' ]

const SEGMENT_END_TOLERANCE = 0.25; //so landing right at the end of a segment after skipping it doesn't count as being inside

//returns null for anything that isn't a valid command
function parseCommand(raw) {
    let data;
    try {
        data = JSON.parse(raw)
    } catch {
        return null;
    }

    if (data?.type !== 'command' || !ACTIONS.includes(data.action)) return null;

    if (data.action === 'seek') {
        if (!Number.isFinite(data.value) || data.value < 0) return null;
        return { type: 'command', action: 'seek', value: data.value };
    }

    return { type: 'command', action: data.action };
}

function findActiveSegment(segments, time) {
    return segments.find(([ start, end ]) => time >= start && time < end - SEGMENT_END_TOLERANCE);
}

//overlapping segments become one, so they're skipped together
function mergeSegments(segments) {
    let merged = []
    for (let [ start, end ] of [ ...segments ].sort((a, b) => a[0] - b[0])) {
        let last = merged[merged.length - 1]
        if (last && start <= last[1]) {
            last[1] = Math.max(last[1], end)
        } else {
            merged.push([ start, end ])
        }
    }

    return merged;
}

module.exports = {
    parseCommand,
    findActiveSegment,
    mergeSegments
}
