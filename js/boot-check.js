// Classic (non-module) script. ES modules do not load from file:// and fail silently,
// so if the app has not announced itself shortly after load, show a helpful message.
window.addEventListener('load', function () {
    setTimeout(function () {
        if (window.__rifBooted) return;
        var panel = document.getElementById('boot-error');
        if (panel) panel.hidden = false;
    }, 2000);
});
