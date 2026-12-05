/*
 * Timezone helpers (default Asia/Kolkata) for the send window and daily cap.
 */

export function zonedParts(date = new Date(), timeZone = 'Asia/Kolkata') {
    const parts = Object.fromEntries(
        new Intl.DateTimeFormat('en-CA', {
            timeZone,
            year: 'numeric',
            month: '2-digit',
            day: '2-digit',
            hour: '2-digit',
            minute: '2-digit',
            hourCycle: 'h23'
        }).formatToParts(date).map(part => [part.type, part.value])
    );

    return {
        dayKey: `${parts.year}-${parts.month}-${parts.day}`,
        minutes: Number(parts.hour) * 60 + Number(parts.minute)
    };
}

export function parseWindow(window = '10:00-13:00') {
    const [start, end] = window.split('-').map(value => {
        const [hours, minutes] = value.split(':').map(Number);
        return hours * 60 + minutes;
    });
    return { start, end };
}

export function inSendWindow(date, window, timeZone) {
    const { minutes } = zonedParts(date, timeZone);
    const { start, end } = parseWindow(window);
    return minutes >= start && minutes < end;
}

export function randomGapMs(range = '3-8', random = Math.random) {
    const [min, max] = range.split('-').map(Number);
    return Math.round((min + random() * (max - min)) * 60 * 1000);
}
