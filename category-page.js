'use strict';
const categoryShare = document.getElementById('sharePage');
if (categoryShare) {
    categoryShare.hidden = false;
    categoryShare.addEventListener('click', async () => {
        const url = new URL(window.location.pathname, window.location.origin).href;
        const title = document.title;
        if (navigator.share) {
            try { await navigator.share({ title, url }); return; }
            catch (error) { if (error.name === 'AbortError') return; }
        }
        if (navigator.clipboard?.writeText) {
            try {
                await navigator.clipboard.writeText(url);
                document.getElementById('sharePageStatus').textContent = 'Link copiado.';
                return;
            } catch { /* Use the share composer if clipboard access is unavailable. */ }
        }
        window.location.href = 'https://wa.me/?text=' + encodeURIComponent(title + ' ' + url);
    });
}
