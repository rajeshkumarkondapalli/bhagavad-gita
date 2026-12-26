// RFC 5545 helpers for exporting a party itinerary as an iCalendar feed.

function formatUtc(iso) {
  return new Date(iso).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
}

function escapeText(value) {
  return String(value || '')
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r?\n/g, '\\n');
}

// Lines longer than 75 octets must be folded with CRLF + space.
function fold(line) {
  const out = [];
  let rest = line;
  while (Buffer.byteLength(rest, 'utf8') > 75) {
    let cut = 75;
    while (Buffer.byteLength(rest.slice(0, cut), 'utf8') > 75) cut--;
    if (/[\uD800-\uDBFF]/.test(rest[cut - 1])) cut--; // never through the middle of an emoji
    out.push(rest.slice(0, cut));
    rest = ' ' + rest.slice(cut);
  }
  out.push(rest);
  return out.join('\r\n');
}

function buildCalendar(party, { partyUrl = '' } = {}) {
  const stamp = formatUtc(new Date().toISOString());
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Party Buddy//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    `X-WR-CALNAME:${escapeText(party.title)}`,
  ];

  for (const stop of party.stops) {
    const description = [party.description, stop.notes, `Invitation: ${partyUrl}`]
      .filter(Boolean)
      .join('\n\n');
    lines.push(
      'BEGIN:VEVENT',
      `UID:${party.id}-${stop.id}@party-buddy`,
      `DTSTAMP:${stamp}`,
      `DTSTART:${formatUtc(stop.start)}`,
      `DTEND:${formatUtc(stop.end)}`,
      `SUMMARY:${escapeText(`${party.title} – ${stop.name}`)}`,
      `LOCATION:${escapeText(stop.address)}`,
      `DESCRIPTION:${escapeText(description)}`,
      `URL:${partyUrl}`,
      'BEGIN:VALARM',
      'ACTION:DISPLAY',
      `DESCRIPTION:${escapeText(`${stop.name} starts soon`)}`,
      'TRIGGER:-PT30M',
      'END:VALARM',
      'END:VEVENT',
    );
  }

  lines.push('END:VCALENDAR');
  return lines.map(fold).join('\r\n') + '\r\n';
}

export { buildCalendar, escapeText, formatUtc };
