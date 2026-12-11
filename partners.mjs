import { partners } from './partners-config.mjs';
export function approvedPartners(entries) {
    if (!Array.isArray(entries)) return [];
    const result = [];
    for (const entry of entries) {
        if (result.length >= 3) break;
        if (!entry || (entry.expiresAt && Date.parse(entry.expiresAt)<=Date.now()) || (entry.validUntil && entry.validUntil<=Date.now()) || entry.active !== true || typeof entry.name !== 'string' || typeof entry.description !== 'string' || typeof entry.url !== 'string') continue;
        const name = entry.name.trim(), description = entry.description.trim();
        if (!name || name.length > 60 || !description || description.length > 100 || entry.url.length > 500) continue;
        let url = null;
        if (entry.url) {try { url = new URL(entry.url); } catch { continue; }
        if (url.protocol !== 'https:' || url.username || url.password || !url.hostname) continue;}
        else if (entry.permanent !== true && entry.allowNoLink !== true) continue;
        const officialXtlLogo = entry.permanent === true && entry.name === 'XTL TECH' && entry.logo === '/img/parceiros/xtl-wordmark-white.svg';
        const logo = officialXtlLogo || (typeof entry.logo === 'string' && /^\/img\/parceiros\/[a-z0-9_-]+\.(?:webp|png|jpg)$/i.test(entry.logo)) ? entry.logo : null;
        result.push({ name, description, url: url?.href || '', logo });
    }
    return result;
}
export function renderPartners(root, entries = partners) {
    if (!root) return;
    const list = root.querySelector('[data-partners-list]');
    if (!list) return;
    const doc = root.ownerDocument;
    list.replaceChildren();
    root.hidden = true;
    for (const p of approvedPartners(entries)) {
        const link = doc.createElement(p.url?'a':'div');
        link.className = 'partner-card';
        if(p.url){link.href = p.url;link.target = '_blank';link.rel = 'sponsored noopener noreferrer';}
        if (p.logo) {
            const img = doc.createElement('img');
            img.src = p.logo;
            img.alt = '';
            img.width = 48; img.height = 48;
            if(p.logo === '/img/parceiros/xtl-wordmark-white.svg') { img.className = 'partner-xtl-logo'; img.width = 80; img.height = 30; }
            img.loading = 'lazy'; img.decoding = 'async';
            img.addEventListener('error', () => img.remove(), { once: true });
            link.append(img);
        }
        const copy = doc.createElement('span');
        const title = doc.createElement('strong'); title.textContent = p.name;
        const desc = doc.createElement('small'); desc.textContent = p.description;
        copy.append(title, desc); link.append(copy);
        list.append(link);
    }
    root.hidden = list.childElementCount === 0;
}
// The checkout explicitly renders this slot only after a successful non-test pre-registration.

// Public website and checkout display only the permanent technology partner.
// Advertising contracts and the TV playlist remain managed independently.
export async function loadCheckoutPartners(){ return partners; }
