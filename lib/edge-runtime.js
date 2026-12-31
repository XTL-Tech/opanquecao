'use strict';
// The existing Vercel deployment keeps its own origin and credentials.
const edge = () => process.env.XTL_EDGE_RUNTIME === 'true';
function origin() {
  if (!edge()) return 'https://opanquecao.vercel.app';
  const value = process.env.XTL_PUBLIC_ORIGIN;
  if (!value || !/^https:\/\/[a-z0-9.-]+$/.test(value) || new URL(value).origin !== value)
    throw Error('Missing trusted origin');
  return value;
}
function database() {
  if (!edge()) return process.env.DATABASE_URL;
  const url = process.env.XTL_STAFF_DATABASE_URL;
  if (!url) return;
  try {
    const db = new URL(url);
    if (['postgres:', 'postgresql:'].includes(db.protocol) && db.hostname.endsWith('.neon.tech')
        && db.username && db.password && url !== process.env.DATABASE_URL) return url;
  } catch { /* Fail closed. */ }
}
module.exports = {origin,database,edge};
