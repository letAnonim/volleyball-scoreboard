// Room code -> ntfy channel. The code is 4 characters (no 0/O, 1/I/L), which is short:
// anyone who guesses a code can watch that score. Fine for a volleyball score.
export const PREFIX = 'vb-5a6457eb-';
export const ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';

export function clean(s) {
  return [...String(s || '').toUpperCase()].filter(c => ALPHABET.includes(c)).join('').slice(0, 4);
}

export const topicOf = code => PREFIX + code;

// Room from the link (?r=K7QM); ?topic=... still works for an exact channel name.
export function fromUrl() {
  const q = new URLSearchParams(location.search);
  const code = clean(q.get('r') || q.get('room'));
  if (code.length === 4) return {code, topic: topicOf(code)};
  const topic = q.get('topic');
  if (topic) return {code: '', topic};
  return null;
}
